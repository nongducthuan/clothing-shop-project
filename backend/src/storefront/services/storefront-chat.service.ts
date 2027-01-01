import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { AiService, ChatMessageHistory } from '../../services/aiService';
import { getErrorMessage } from '../../utils/errorMessage';

export interface ChatPayload {
  message?: string;
  sessionId?: string;
  language?: string;
}

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_CHAT_SESSIONS = 500;

type ChatSessionEntry = {
  history: ChatMessageHistory[];
  lastAccess: number;
};

@Injectable()
export class StorefrontChatService {
  constructor(private readonly aiService: AiService) {}

  // Keep bounded session history in the singleton provider so memory cannot grow indefinitely.
  private readonly activeChatSessions = new Map<string, ChatSessionEntry>();

  private pruneSessions(now: number): void {
    for (const [id, entry] of this.activeChatSessions) {
      if (now - entry.lastAccess > SESSION_TTL_MS) {
        this.activeChatSessions.delete(id);
      }
    }
    while (this.activeChatSessions.size >= MAX_CHAT_SESSIONS) {
      const oldestKey = this.activeChatSessions.keys().next().value;
      if (oldestKey === undefined) break;
      this.activeChatSessions.delete(oldestKey);
    }
  }

  async handleChat(
    payload: ChatPayload,
    acceptLanguage?: string,
    languageHeader?: string,
  ) {
    try {
      const { message, language } = payload;
      const lang = language || acceptLanguage || languageHeader || 'vi';
      if (!message) {
        throw new BadRequestException({ error: 'Message content is required.' });
      }
      const reply = await this.aiService.generateAiResponse(message, [], lang);
      return { reply };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error('[AI Engine Error]:', getErrorMessage(error) || error);
      throw new InternalServerErrorException({ error: 'Internal AI Engine error occurred.' });
    }
  }

  async handleChatWithHistory(
    payload: ChatPayload,
    acceptLanguage?: string,
    languageHeader?: string,
  ) {
    try {
      const { message, sessionId, language } = payload;
      const lang = language || acceptLanguage || languageHeader || 'vi';
      if (!message || !sessionId) {
        throw new BadRequestException({ error: 'Both message and sessionId are required.' });
      }

      const now = Date.now();
      this.pruneSessions(now);

      let session = this.activeChatSessions.get(sessionId);
      if (!session) {
        session = { history: [], lastAccess: now };
        this.activeChatSessions.set(sessionId, session);
      } else {
        // Refresh insertion order for LRU eviction.
        this.activeChatSessions.delete(sessionId);
        session.lastAccess = now;
        this.activeChatSessions.set(sessionId, session);
      }
      const reply = await this.aiService.generateAiResponse(message, session.history, lang);

      session.history.push({ role: 'user', content: message });
      session.history.push({ role: 'ai', content: reply });
      if (session.history.length > 8) {
        session.history = session.history.slice(-8);
      }
      return { reply };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error('[AI Engine Error]:', getErrorMessage(error) || error);
      throw new InternalServerErrorException({ error: 'Internal AI Engine error occurred.' });
    }
  }

  clearChatHistory(payload: ChatPayload) {
    const { sessionId } = payload;
    if (!sessionId) {
      throw new BadRequestException({ error: 'Session ID is required.' });
    }
    this.activeChatSessions.delete(sessionId);
    return { message: 'Chat history cleared successfully.' };
  }
}
