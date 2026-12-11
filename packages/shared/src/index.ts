/** A question pack is static JSON served from /packs/<id>.json and cached at the edge. */
export interface QuestionPack {
  id: string;
  title: string;
  /** Total time for the whole pack, in seconds. */
  timeLimitSec: number;
  questions: Question[];
}

export interface Question {
  id: string;
  /** Topic label, e.g. "ความสามารถทางภาษา" */
  topic: string;
  prompt: string;
  choices: string[];
  /** Index into `choices`. */
  answerIndex: number;
  explanation: string;
}

/** Response shape of GET /api/me */
export interface MeResponse {
  user: { id: string; name: string; image: string | null } | null;
  /** Where the session came from: the signed cookie cache or a D1 read. */
  sessionSource?: 'cookie-cache' | 'database';
}

export const AUTH_BASE_PATH = '/api/auth';
