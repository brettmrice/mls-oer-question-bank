import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAutoUnlockCachedShardIds } from '@/lib/shardCache';
import type { DownloadedShardRecord } from '@/lib/db';
import type { ManifestData } from '@/types/question';

const mockGetAppState = vi.fn();
const mockToArrayDownloadedShards = vi.fn<() => Promise<DownloadedShardRecord[]>>();

vi.mock('@/lib/db', () => ({
  db: {
    appState: {
      get: (...args: unknown[]) => mockGetAppState(...args),
    },
    downloadedShards: {
      toArray: () => mockToArrayDownloadedShards(),
    },
  },
}));

const manifest: ManifestData = {
  version: '1.0.0',
  generatedAt: '2026-11-21T00:00:00Z',
  license: 'CC0-1.0',
  totalQuestions: 300,
  questionsWithSiblings: 0,
  similarityThreshold: 0.9,
  embeddingModel: 'Xenova/bge-small-en-v1.5',
  sourceEmbeddingModel: 'BAAI/bge-small-en-v1.5',
  embeddingDim: 384,
  vectorQuantization: 'int8',
  centroids: {
    path: 'vectors/topic_centroids.bin',
    bytes: 1024,
    sha256: 'cent',
    dtype: 'float32',
    dim: 384,
    shardOrder: ['CH_01', 'HE_01', 'MI_01'],
  },
  prebuiltCatalog: { path: 'p.json', bytes: 0, sha256: '', count: 0 },
  disciplines: {},
  shards: [
    {
      shardId: 'CH_01',
      disciplineCode: 'CH',
      disciplineName: 'Chemistry',
      topicCode: 'CH_01',
      topicName: 'Electrolytes',
      questionCount: 100,
      parquet: { path: 'topics/CH_01.parquet', bytes: 100, sha256: 'p1' },
      vectors: { path: 'vectors/CH_01.vec.bin', bytes: 100, sha256: 'vec-ch-v2' },
      ids: { path: 'vectors/CH_01.ids.json', bytes: 50, sha256: 'ids-ch-v2' },
      bloomHistogram: {},
      difficultyHistogram: {},
      questionTypeHistogram: {},
      topKeywords: [],
    },
    {
      shardId: 'HE_01',
      disciplineCode: 'HE',
      disciplineName: 'Hematology',
      topicCode: 'HE_01',
      topicName: 'Anemias',
      questionCount: 100,
      parquet: { path: 'topics/HE_01.parquet', bytes: 100, sha256: 'p2' },
      vectors: { path: 'vectors/HE_01.vec.bin', bytes: 100, sha256: 'vec-he-v2' },
      ids: { path: 'vectors/HE_01.ids.json', bytes: 50, sha256: 'ids-he-v2' },
      bloomHistogram: {},
      difficultyHistogram: {},
      questionTypeHistogram: {},
      topKeywords: [],
    },
    {
      shardId: 'MI_01',
      disciplineCode: 'MI',
      disciplineName: 'Microbiology',
      topicCode: 'MI_01',
      topicName: 'Bacteriology',
      questionCount: 100,
      parquet: { path: 'topics/MI_01.parquet', bytes: 100, sha256: 'p3' },
      vectors: { path: 'vectors/MI_01.vec.bin', bytes: 100, sha256: 'vec-mi-v1' },
      ids: { path: 'vectors/MI_01.ids.json', bytes: 50, sha256: 'ids-mi-v1' },
      bloomHistogram: {},
      difficultyHistogram: {},
      questionTypeHistogram: {},
      topKeywords: [],
    },
  ],
  subsetTags: [],
  parseSummary: {},
};

describe('getAutoUnlockCachedShardIds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns [] when the embedding model is not cached, even if shards are cached', async () => {
    mockGetAppState.mockResolvedValue(undefined);
    mockToArrayDownloadedShards.mockResolvedValue([
      {
        shardId: 'CH_01',
        vecSha256: 'vec-ch-v2',
        idsSha256: 'ids-ch-v2',
        bytes: 150,
        downloadedAt: '2026-11-21T00:00:00Z',
      },
    ]);

    expect(await getAutoUnlockCachedShardIds(manifest)).toEqual([]);
  });

  it('returns [] when the embedding model is cached but no shards are cached', async () => {
    mockGetAppState.mockResolvedValue({ key: 'semanticModelReady', value: true });
    mockToArrayDownloadedShards.mockResolvedValue([]);

    expect(await getAutoUnlockCachedShardIds(manifest)).toEqual([]);
  });

  it('returns only up-to-date cached shards when the model is cached, excluding update_available and not_downloaded', async () => {
    mockGetAppState.mockResolvedValue({ key: 'semanticModelReady', value: true });
    mockToArrayDownloadedShards.mockResolvedValue([
      {
        shardId: 'CH_01',
        vecSha256: 'vec-ch-v2',
        idsSha256: 'ids-ch-v2',
        bytes: 150,
        downloadedAt: '2026-11-21T00:00:00Z',
      },
      {
        shardId: 'HE_01',
        vecSha256: 'vec-he-v1-stale',
        idsSha256: 'ids-he-v2',
        bytes: 150,
        downloadedAt: '2026-11-20T00:00:00Z',
      },
    ]);

    expect(await getAutoUnlockCachedShardIds(manifest)).toEqual(['CH_01']);
  });
});
