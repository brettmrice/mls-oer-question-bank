import Dexie, { type Table } from 'dexie';
import type { FilterState, QuestionRecord } from '@/types/question';

export interface DownloadedShardRecord {
  shardId: string;
  topicCode: string;
  vecSha256: string;
  idsSha256: string;
  totalBytes: number;
  cachedAt: string;
}

export interface QuizRemixProvenance {
  title: string;
  author?: string;
  shareUrl?: string;
  remixedAt: string;
}

export interface QuizWorkspaceRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  questionIds: string[];
  customPoints: Record<string, number>;
  tags?: string[];
  sourcePrebuiltId?: string;
  remixedFrom?: QuizRemixProvenance;
  lastSyncedAt?: string;
}

export type QuestionRating = 'good' | 'bad';

export interface SavedQuestionRecord {
  questionId: string;
  bookmarkedAt: string;
  personalNote: string;
  rating?: QuestionRating | null;
}

export interface AppStateRecord {
  key: string;
  value: unknown;
}

export interface RemixedQuestionRecord {
  id: string;
  parentQuestionId: string;
  remixedFromId: string;
  createdAt: string;
  updatedAt: string;
  rationaleNote?: string;
  submittedIssueUrl?: string;
  submittedIssueNumber?: number;
  question: QuestionRecord;
}

export interface SemanticSearchHistoryRecord {
  id: string;
  kind?: 'semantic' | 'keyword';
  prompt: string;
  resultCount: number;
  filters: FilterState;
  activeSemanticShards: string[];
  timestamp: number;
  locked?: boolean;
  linkedQuizIds?: string[];
  note?: string;
}

export class MlsOerDb extends Dexie {
  downloadedShards!: Table<DownloadedShardRecord, string>;
  quizzes!: Table<QuizWorkspaceRecord, string>;
  savedQuestions!: Table<SavedQuestionRecord, string>;
  appState!: Table<AppStateRecord, string>;
  remixedQuestions!: Table<RemixedQuestionRecord, string>;
  semanticSearchHistory!: Table<SemanticSearchHistoryRecord, string>;

  constructor() {
    super('MlsOerQuestionBankDB');
    this.version(1).stores({
      downloadedShards: 'shardId, topicCode, vecSha256, cachedAt',
      quizzes: 'id, name, updatedAt',
      savedQuestions: 'questionId, bookmarkedAt',
      appState: 'key',
    });
    this.version(2).stores({
      downloadedShards: 'shardId, topicCode, vecSha256, cachedAt',
      quizzes: 'id, name, updatedAt',
      savedQuestions: 'questionId, bookmarkedAt',
      appState: 'key',
      remixedQuestions: 'id, parentQuestionId, updatedAt',
    });
    this.version(3).stores({
      downloadedShards: 'shardId, topicCode, vecSha256, cachedAt',
      quizzes: 'id, name, updatedAt',
      savedQuestions: 'questionId, bookmarkedAt',
      appState: 'key',
      remixedQuestions: 'id, parentQuestionId, updatedAt',
      semanticSearchHistory: 'id, timestamp',
    });
  }
}

export const db = new MlsOerDb();
