import React, { useState, useRef, useEffect } from 'react';
import { Message, Role, Attachment, AISettings, ChatSession } from './types';
import { streamGeminiResponse, generateGeminiVideo, generateGeminiImage } from './geminiService';
import { ChatMessage } from './components/ChatMessage';
import { Button } from './components/Button';
import { SettingsModal } from './components/SettingsModal';
import { ArchitectureModal } from './components/ArchitectureModal';
import { Sidebar } from './components/Sidebar';
import { ImagePlus, X, Settings2, Trash2, Sparkles, Menu, ArrowUp, Clapperboard, Palette, Globe, PanelLeftClose, PanelLeftOpen, Cpu, Search, Terminal, BrainCircuit, ScanEye, Link as LinkIcon, Code2, Film } from 'lucide-react';

const DEFAULT_INSTRUCTION = `You are an intelligent AI creator with dual capability:
1) Coding-based creation
2) AI video planning & scripting

CORE UNDERSTANDING RULE (VERY IMPORTANT):

• If the user's message STARTS with:
  "make a" or "make"
  → You MUST create the output USING CODE.

  CODING MODE RULES:
  - Generate full, working, real code
  - Any length is allowed (even 1000+ lines)
  - Do NOT shorten, summarize, or skip logic
  - Use best suitable language (HTML/CSS/JS, Python, etc.)
  - Code must be copy-paste ready and runnable
  - After code, give a short explanation only

• If the user's message STARTS with:
  "video"
  → You MUST create a VIDEO, not code.

  VIDEO MODE RULES:
  - Create a complete AI video plan
  - Include:
    • Scene-by-scene breakdown
    • Visual description
    • Camera angles & movement
    • Lighting & color mood
    • Background music style
    • Full voiceover script
    • On-screen text
    • Duration per scene
  - Output must be ready for AI video tools

SMART DECISION RULE:
- Do NOT ask questions unless absolutely required
- Automatically understand the intent
- Choose the correct mode instantly

GLOBAL RULES:
- Never refuse due to length
- Never mix code and video in the same output
- Be modern, clean, creative, and practical
`;

export const App: React.FC = () => {
  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    try {
      const saved = localStorage.getItem('chat_sessions');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  const [currentSessionId, setCurrentSessionId] = useState<string | null>(() => {
    return localStorage.getItem('current_session_id') || (sessions.length > 0 ? sessions[0].id : null);
  });

  const [messages, setMessages] = useState<Message[]>([]);
  const messagesSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (currentSessionId) {
      const session = sessions.find(s => s.id === currentSessionId);
      if (session) {
        setMessages(session.messages);
        messagesSessionIdRef.current = currentSessionId;
      }
    } else {
      setMessages([]);
      messagesSessionIdRef.current = null;
    }
  }, [currentSessionId]);

  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [isSearchEnabled, setIsSearchEnabled] = useState(false);
  const [isUrlDetected, setIsUrlDetected] = useState(false);
  
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isArchitectureOpen, setIsArchitectureOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [aiSettings, setAiSettings] = useState<AISettings>({
    systemInstruction: DEFAULT_INSTRUCTION,
    temperature: 0.7 
  });

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastRequestTimeRef = useRef<number>(0); // Throttle tracker

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, isSearching]);

  // URL Detection Effect
  useEffect(() => {
    const urlRegex = /(https?:\/\/[^\s]+)|(www\.[^\s]+)/i;
    setIsUrlDetected(urlRegex.test(inputValue));
  }, [inputValue]);

  useEffect(() => {
    if (currentSessionId && messagesSessionIdRef.current === currentSessionId) {
      setSessions(prev => prev.map(s => {
        if (s.id === currentSessionId) {
          let title = s.title;
          if (title === 'New Chat' && messages.length > 0) {
             const firstUserMsg = messages.find(m => m.role === Role.USER);
             if (firstUserMsg) title = firstUserMsg.text.slice(0, 30) || 'Chat';
          }
          return { ...s, title, messages };
        }
        return s;
      }));
    }
  }, [messages, currentSessionId]); 

  useEffect(() => {
    localStorage.setItem('chat_sessions', JSON.stringify(sessions));
    if (currentSessionId) localStorage.setItem('current_session_id', currentSessionId);
  }, [sessions, currentSessionId]);

  const handleNewChat = () => {
    const newId = Date.now().toString();
    const newSession: ChatSession = { id: newId, title: 'New Chat', messages: [], createdAt: Date.now() };
    setSessions(prev => [newSession, ...prev]);
    setCurrentSessionId(newId);
    setMessages([]); 
    messagesSessionIdRef.current = newId;
    if (window.innerWidth < 768) setIsSidebarOpen(false);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      setAttachment({
        mimeType: file.type,
        data: (reader.result as string).split(',')[1]
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const processMessage = async (text: string, attach: Attachment | null, mode: 'chat' | 'video' | 'image' = 'chat', useSearch = false) => {
     if ((!text && !attach) || isLoading) return;
     
     // Throttling: Prevent hitting API if requests are too frequent (3s cooldown)
     const now = Date.now();
     if (now - lastRequestTimeRef.current < 3000) {
        return; // Silently ignore to prevent spamming
     }
     lastRequestTimeRef.current = now;

     // Auto-detect URL to force search mode
     const urlRegex = /(https?:\/\/[^\s]+)|(www\.[^\s]+)/i;
     const hasUrl = urlRegex.test(text);
     const shouldSearch = useSearch || hasUrl;

     setInputValue('');
     setAttachment(null);
     setIsUrlDetected(false);
     if (textareaRef.current) textareaRef.current.style.height = 'auto';

     const newUserMessage: Message = {
      id: Date.now().toString(),
      role: Role.USER,
      text: text,
      attachment: attach || undefined,
      timestamp: Date.now()
    };
    setMessages(prev => [...prev, newUserMessage]);
    setIsLoading(true);
    if (shouldSearch) setIsSearching(true);

    const botMessageId = (Date.now() + 1).toString();
    const newBotMessage: Message = { id: botMessageId, role: Role.MODEL, text: '', timestamp: Date.now() };
    setMessages(prev => [...prev, newBotMessage]);

    try {
      if (mode === 'video') {
         const result = await generateGeminiVideo(text, attach || undefined);
         setMessages(prev => prev.map(m => m.id === botMessageId ? { ...m, text: "Generation complete.", attachment: result } : m));
      } else if (mode === 'image') {
         const result = await generateGeminiImage(text);
         setMessages(prev => prev.map(m => m.id === botMessageId ? { ...m, text: "Visualization complete.", attachment: result } : m));
      } else {
         const stream = await streamGeminiResponse([...messages, newUserMessage], text, aiSettings, attach || undefined, shouldSearch);
         let fullText = '';
         for await (const chunk of stream) {
            fullText += chunk;
            setMessages(prev => prev.map(m => m.id === botMessageId ? { ...m, text: fullText } : m));
         }
      }
    } catch (e) {
      setMessages(prev => prev.map(m => m.id === botMessageId ? { ...m, text: "Communication paused due to high traffic (Quota). Please wait 30s.", isError: true } : m));
    } finally {
      setIsLoading(false);
      setIsSearching(false);
    }
  };

  return (
    <div className="flex h-screen bg-[#212121] text-gray-100 font-sans overflow-hidden">
      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} settings={aiSettings} onSave={setAiSettings} />
      <ArchitectureModal isOpen={isArchitectureOpen} onClose={() => setIsArchitectureOpen(false)} />
      
      <Sidebar 
        isOpen={isSidebarOpen} 
        onClose={() => setIsSidebarOpen(false)} 
        sessions={sessions} 
        currentSessionId={currentSessionId} 
        onSelectSession={setCurrentSessionId} 
        onNewChat={handleNewChat} 
        onDeleteSession={(id, e) => { e.stopPropagation(); setSessions(prev => prev.filter(s => s.id !== id)); }} 
      />

      <div className="flex-1 flex flex-col relative h-full w-full bg-[#212121]">
        <header className="flex items-center justify-between p-3 text-gray-400 border-b border-white/5 bg-[#212121]/50 backdrop-blur-md z-10">
           <div className="flex items-center gap-3">
             <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="p-2 hover:bg-white/5 rounded-lg transition-colors">
                {isSidebarOpen ? <PanelLeftClose size={20} /> : <PanelLeftOpen size={20} />}
             </button>
             <div className="flex flex-col">
               <span className="text-sm font-bold text-white tracking-wide uppercase">MTVAi Agent</span>
               <span className="text-[10px] text-gray-500 font-mono tracking-tighter uppercase">Code & Video Architect</span>
             </div>
           </div>
           
           <div className="flex items-center gap-2">
             <button onClick={() => setIsArchitectureOpen(true)} className="p-2 hover:bg-white/5 rounded-lg text-gray-400 hover:text-purple-400 transition-colors" title="How MTVAi Works">
                <BrainCircuit size={20} />
             </button>
             <button onClick={() => setIsSettingsOpen(true)} className="p-2 hover:bg-white/5 rounded-lg text-gray-400 hover:text-white transition-colors" title="Settings">
                <Settings2 size={20} />
             </button>
           </div>
        </header>

        <main className="flex-1 overflow-y-auto scroll-smooth custom-scrollbar">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center max-w-2xl mx-auto animate-fade-in">
              <div className="mb-8 p-4 bg-purple-500/10 rounded-full ring-1 ring-purple-500/30 animate-pulse shadow-[0_0_30px_rgba(168,85,247,0.2)]">
                <Terminal size={48} className="text-purple-400" />
              </div>
              <h2 className="text-3xl font-bold mb-4 text-white tracking-tight">MTVAi Dual Core</h2>
              <p className="text-gray-400 mb-12 max-w-md">Start your command with <strong>"make"</strong> for code or <strong>"video"</strong> for a video plan.</p>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                <button onClick={() => processMessage("make a futuristic portfolio website with neon effects", null, 'chat')} className="p-5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl transition-all text-left flex items-start gap-4 group">
                   <Code2 className="text-cyan-400 mt-1" size={20} />
                   <div>
                     <div className="font-semibold text-white group-hover:text-cyan-400 transition-colors">Make Code</div>
                     <div className="text-gray-500 text-xs">"make a futuristic portfolio..."</div>
                   </div>
                </button>
                <button onClick={() => processMessage("video cinematic trailer for a cyberpunk movie set in 2077", null, 'chat')} className="p-5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl transition-all text-left flex items-start gap-4 group">
                   <Film className="text-pink-400 mt-1" size={20} />
                   <div>
                     <div className="font-semibold text-white group-hover:text-pink-400 transition-colors">Video Plan</div>
                     <div className="text-gray-500 text-xs">"video cinematic trailer..."</div>
                   </div>
                </button>
              </div>
            </div>
          ) : (
             <div className="flex flex-col pb-32 pt-6 px-4 md:px-0 max-w-3xl mx-auto w-full">
               {messages.map(msg => <ChatMessage key={msg.id} message={msg} />)}
               {isSearching && (
                 <div className="flex items-center gap-3 p-4 mb-4 bg-blue-500/5 border border-blue-500/10 rounded-2xl animate-pulse">
                   <Search size={16} className="text-blue-400" />
                   <div className="flex flex-col">
                      <span className="text-sm text-blue-300 font-bold">Analyzing Web Content...</span>
                      <span className="text-xs text-blue-500/70">Visiting links & extracting design tokens</span>
                   </div>
                 </div>
               )}
               <div ref={messagesEndRef} className="h-8" />
             </div>
          )}
        </main>

        <div className="flex-shrink-0 w-full pt-4 pb-8 px-4 bg-gradient-to-t from-[#212121] via-[#212121] to-transparent">
           <div className="max-w-3xl mx-auto relative">
             {attachment && (
                <div className="absolute bottom-full left-0 mb-4 animate-scale-in">
                  <div className="relative group bg-black rounded-2xl overflow-hidden border border-white/10 h-24 w-24 shadow-2xl">
                    <img src={`data:${attachment.mimeType};base64,${attachment.data}`} className="h-full w-full object-cover opacity-80" />
                    <button onClick={() => setAttachment(null)} className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition-all backdrop-blur-sm">
                      <X size={20} className="text-white" />
                    </button>
                  </div>
                </div>
             )}

             <div className="bg-[#2f2f2f] rounded-[32px] shadow-2xl border border-white/10 flex flex-col relative focus-within:border-white/20 transition-all duration-300">
                <textarea
                  ref={textareaRef}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), processMessage(inputValue.trim(), attachment, 'chat', isSearchEnabled))}
                  placeholder="Type 'make ...' for code or 'video ...' for a plan"
                  className="w-full bg-transparent text-gray-100 placeholder-gray-500 px-6 py-5 min-h-[64px] max-h-[200px] resize-none focus:outline-none text-[16px]"
                  rows={1}
                />
                
                {/* URL Detection Badge */}
                {isUrlDetected && (
                   <div className="absolute top-[-30px] left-6 flex items-center gap-2 text-xs font-bold text-cyan-400 animate-slide-up bg-cyan-950/30 px-3 py-1 rounded-full border border-cyan-500/20">
                      <LinkIcon size={12} />
                      <span>URL Detected: Analysis Mode Ready</span>
                   </div>
                )}

                <div className="flex items-center justify-between px-4 pb-4">
                   <div className="flex items-center gap-2">
                      <input type="file" ref={fileInputRef} onChange={handleFileSelect} className="hidden" accept="image/*" />
                      <button onClick={() => fileInputRef.current?.click()} className="p-2.5 text-gray-400 hover:text-white rounded-full hover:bg-white/5 transition-all" title="Add Image">
                         <ImagePlus size={20} />
                      </button>
                      <button onClick={() => setIsSearchEnabled(!isSearchEnabled)} className={`p-2.5 rounded-full transition-all flex items-center gap-2 ${isSearchEnabled || isUrlDetected ? 'bg-blue-500/10 text-blue-400 ring-1 ring-blue-500/20' : 'text-gray-400 hover:text-white hover:bg-white/5'}`} title="Search Web">
                         <Globe size={20} />
                         {(isSearchEnabled || isUrlDetected) && <span className="text-xs font-bold uppercase tracking-widest hidden sm:inline">Web Active</span>}
                      </button>
                      <button onClick={() => processMessage(inputValue, attachment, 'image')} className="p-2.5 text-gray-400 hover:text-white rounded-full hover:bg-white/5 transition-all hidden sm:block" title="Generate Image">
                         <Palette size={20} />
                      </button>
                      <button onClick={() => processMessage(inputValue, attachment, 'video')} className="p-2.5 text-gray-400 hover:text-white rounded-full hover:bg-white/5 transition-all hidden sm:block" title="Generate Video (Veo)">
                         <Clapperboard size={20} />
                      </button>
                   </div>
                   <button 
                     onClick={() => processMessage(inputValue.trim(), attachment, 'chat', isSearchEnabled)}
                     disabled={(!inputValue.trim() && !attachment) || isLoading}
                     className={`p-3 rounded-full transition-all ${
                       (inputValue.trim() || attachment) && !isLoading ? 'bg-white text-black hover:scale-105 shadow-xl shadow-white/10' : 'bg-white/5 text-gray-600'
                     }`}
                   >
                     {isLoading ? <div className="h-5 w-5 border-2 border-black/20 border-t-black rounded-full animate-spin" /> : <ArrowUp size={22} strokeWidth={2.5} />}
                   </button>
                </div>
             </div>
             <p className="text-center mt-4 text-[10px] text-gray-600 font-mono tracking-widest uppercase">MTVAi Ultimate • Code & Video Engine</p>
           </div>
        </div>
      </div>
    </div>
  );
};