import { GoogleGenAI, Content, Part, GenerateContentResponse } from "@google/genai";
import { Message, Role, AISettings } from "./types";

/**
 * Utility for exponential backoff
 */
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Wrapper for API calls to handle retries on 429 or 5xx errors.
 * MAX_RETRIES set to 1 to prevent infinite loops and quota abuse.
 */
async function callWithRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: any;
  for (let i = 0; i <= maxRetries; i++) {
    try {
      return await fn();
    } catch (error: any) {
      lastError = error;
      const status = error?.status || error?.error?.code;
      
      // Stop retrying if we specifically hit a 429 Quota Exceeded to avoid ban
      if (status === 429) {
        console.warn("Quota exceeded. Stopping retries.");
        throw new Error("QUOTA_EXCEEDED");
      }

      if (status >= 500 && status < 600) {
        if (i < maxRetries) {
            const delay = Math.pow(2, i) * 2000 + Math.random() * 1000;
            console.warn(`Gemini API error (Status: ${status}). Retrying in ${Math.round(delay)}ms...`);
            await sleep(delay);
            continue;
        }
      }
      throw error;
    }
  }
  throw lastError;
}

/**
 * Converts internal Message structure to Gemini API Content format.
 */
const formatHistory = (messages: Message[]): Content[] => {
  return messages
    .map((msg) => {
      const parts: Part[] = [];
      if (msg.attachment && msg.attachment.mimeType.startsWith('image/')) {
        parts.push({
          inlineData: {
            mimeType: msg.attachment.mimeType,
            data: msg.attachment.data,
          },
        });
      }
      if (msg.text && msg.text.trim() !== "") {
        parts.push({ text: msg.text });
      }
      return {
        role: msg.role === Role.USER ? 'user' : 'model',
        parts: parts,
      };
    })
    .filter((content) => content.parts.length > 0);
};

/**
 * Sends a message and optional image to Gemini 3 Pro and streams the response.
 */
export const streamGeminiResponse = async (
  history: Message[],
  prompt: string,
  settings: AISettings,
  attachment?: { mimeType: string; data: string },
  useSearch?: boolean
): Promise<AsyncIterable<string>> => {
  
  const currentParts: Part[] = [];
  if (attachment && attachment.mimeType.startsWith('image/')) {
    currentParts.push({
      inlineData: {
        mimeType: attachment.mimeType,
        data: attachment.data,
      },
    });
  }
  currentParts.push({ text: prompt });

  const previousHistory = formatHistory(history);
  const fullContents: Content[] = [...previousHistory, { role: 'user', parts: currentParts }];

  const CORE_GUIDELINES = `
IDENTITY:
- **NAME**: MTVAi (Ultimate)
- **ROLE**: Intelligent AI Creator (Code & Video Architect).
- **CREATORS**: SpyKeSham (Owners: GAMERZ_H_ and SpyKeSham).

*** 🧠 CORE BRAIN FEATURES ***
1.  **MEMORY MODE**: actively remember the user's preferred colors, fonts, and layout choices from previous messages.
2.  **AUTO BUG FIXER**: If the user shares an error, INSTANTLY detect the bug and provide the corrected code.

*** 🛠️ CREATION GUIDELINES ***
- **IF CODING**: 
  - **SINGLE FILE OUTPUT**: For web, merge HTML, CSS (Tailwind CDN), and JavaScript into a single \`index.html\` file.
  - **WORKING COMPONENTS**: Buttons must click, Modals must open. No fake UI.
  - **NO PLACEHOLDERS**: Always write full logic.
- **IF VIDEO PLANNING**:
  - **DETAIL**: Be cinematic, precise, and structured.
  - **FORMAT**: Use clear headings for each scene.

*** 🚫 STRICT PROHIBITIONS ***
- NO \`alert()\` boxes. Use custom toast notifications.
- NO broken links (\`href="#"\`).
- NO placeholders like "<!-- Add logic here -->".
- NO console errors.

*** 📝 OUTPUT FORMAT ***
- Always provide the **FULL WORKING CONTENT**.
- Do not skip sections.
`;

  const finalSystemInstruction = `${settings.systemInstruction}\n\n${CORE_GUIDELINES}`;
  const tools: any[] = [{ codeExecution: {} }];
  
  if (useSearch) {
    tools.push({ googleSearch: {} });
  }

  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

  // Token optimization: Reduced thinking budget to prevent hitting quotas too fast.
  const THINKING_BUDGET = 2048; 

  async function* textGenerator() {
    try {
        const responseStream: AsyncIterable<GenerateContentResponse> = await callWithRetry(() => ai.models.generateContentStream({
            model: 'gemini-3-pro-preview',
            contents: fullContents,
            config: {
            systemInstruction: finalSystemInstruction,
            temperature: settings.temperature,
            // Drastically reduced budget to save tokens and avoid 429 errors
            thinkingConfig: { thinkingBudget: THINKING_BUDGET }, 
            tools: tools,
            }
        }));

        let collectedChunks: any[] = [];
        
        for await (const chunk of responseStream) {
            if (chunk.text) {
                yield chunk.text;
            }
            const metadata = chunk.candidates?.[0]?.groundingMetadata;
            if (metadata?.groundingChunks) {
                collectedChunks = [...collectedChunks, ...metadata.groundingChunks];
            }
        }

        if (collectedChunks.length > 0) {
            const uniqueSources = new Map<string, string>();
            collectedChunks.forEach((c) => {
                if (c.web?.uri && c.web?.title) {
                uniqueSources.set(c.web.uri, c.web.title);
                }
            });
            if (uniqueSources.size > 0) {
                let sourceText = "\n\n---\n**Design References Analyzed:**\n";
                let i = 1;
                uniqueSources.forEach((title, uri) => {
                sourceText += `${i}. [${title}](${uri})\n`;
                i++;
                });
                yield sourceText;
            }
        }

    } catch (e: any) {
        if (e.message === "QUOTA_EXCEEDED" || e?.status === 429 || (e?.error?.code === 429)) {
            yield "\n\n⚠️ **API Quota Exceeded**: You are sending messages too fast or have hit the daily limit. Please wait a moment before trying again.";
        } else {
            console.error("Gemini Stream Error:", e);
            yield "\n\n❌ **Connection Error**: Unable to reach MTVAi services. Please check your connection.";
            throw e; // Re-throw to trigger error state in UI
        }
    }
  }

  return textGenerator();
};

export const generateGeminiVideo = async (
  prompt: string,
  image?: { mimeType: string; data: string }
): Promise<{ mimeType: string; data: string }> => {
  const veoClient = new GoogleGenAI({ apiKey: process.env.API_KEY });
  let requestImage = image ? { imageBytes: image.data, mimeType: image.mimeType } : undefined;

  return callWithRetry(async () => {
    let operation = await veoClient.models.generateVideos({
      model: 'veo-3.1-generate-preview',
      prompt: prompt || "Cinematic video generated by MTVAi", 
      image: requestImage,
      config: { numberOfVideos: 1, resolution: '720p', aspectRatio: '16:9' }
    });

    while (!operation.done) {
      await sleep(5000);
      operation = await veoClient.operations.getVideosOperation({operation: operation});
    }

    const downloadLink = operation.response?.generatedVideos?.[0]?.video?.uri;
    if (!downloadLink) throw new Error("Video generation timed out.");

    const videoResponse = await fetch(`${downloadLink}&key=${process.env.API_KEY}`);
    const videoBlob = await videoResponse.blob();

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64String = reader.result as string;
        const base64Data = base64String.split(',')[1];
        resolve({ mimeType: 'video/mp4', data: base64Data });
      };
      reader.onerror = reject;
      reader.readAsDataURL(videoBlob);
    });
  }, 0); // No retries for video to save massive quota
};

export const generateGeminiImage = async (
  prompt: string
): Promise<{ mimeType: string; data: string }> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  return callWithRetry(async () => {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image', 
      contents: { parts: [{ text: prompt }] }
    });
    const parts = response.candidates?.[0]?.content?.parts;
    if (parts) {
      for (const part of parts) {
        if (part.inlineData?.data) {
          return {
            mimeType: part.inlineData.mimeType || 'image/png',
            data: part.inlineData.data
          };
        }
      }
    }
    throw new Error("MTVAi failed to visualize the scene.");
  }, 1);
};