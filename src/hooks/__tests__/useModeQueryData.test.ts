import { useState } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useModeQueryData } from '@/hooks/useModeQueryData';
import * as duckdb from '@/lib/duckdb';
import { DEFAULT_FILTERS, type FilterState, type ManifestData } from '@/types/question';

vi.mock('@/lib/duckdb', () => ({
  queryQuestions: vi.fn(),
  queryAscpPathFacets: vi.fn(),
  queryAvailableBloomLevels: vi.fn(),
  queryBloomCounts: vi.fn(),
  queryKeywordBankCounts: vi.fn(),
  queryMatchingQuestionIds: vi.fn(),
}));

const MOCK_MANIFEST: ManifestData = {
  version: '1.0.0',
  generatedAt: '2026-01-01T00:00:00Z',
  license: 'CC0-1.0',
  totalQuestions: 100,
  questionsWithSiblings: 0,
  similarityThreshold: 0.9,
  embeddingModel: 'test',
  sourceEmbeddingModel: 'test',
  embeddingDims: 384,
  disciplines: [{ code: 'CH', name: 'Chemistry' }],
  subsetTags: [],
  parseSummary: { totalParsed: 100, totalWarnings: 0, warningsByType: {} },
  shards: [
    {
      shardId: 'CH_01',
      disciplineCode: 'CH',
      disciplineName: 'Chemistry',
      topicCode: 'CH_01',
      topicName: 'Electrolytes',
      questionCount: 50,
      parquetUrl: '/topics/CH_01.parquet',
      vectorUrl: '/vectors/CH_01.vec.bin',
      idsUrl: '/vectors/CH_01.ids.json',
      sizeBytes: 1000,
      vectorSizeBytes: 1000,
    },
  ],
};

describe('useModeQueryData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(duckdb.queryAscpPathFacets).mockResolvedValue([]);
    vi.mocked(duckdb.queryAvailableBloomLevels).mockResolvedValue(['RE', 'UN']);
    vi.mocked(duckdb.queryBloomCounts).mockResolvedValue({ RE: 10, UN: 5 });
    vi.mocked(duckdb.queryKeywordBankCounts).mockResolvedValue({
      byDiscipline: new Map(),
      byTopicCode: new Map(),
      byAscpPath: new Map(),
    });
    vi.mocked(duckdb.queryMatchingQuestionIds).mockResolvedValue(new Set());
  });

  it('maintains independent cached state for explore and search without re-querying on parent re-renders', async () => {
    vi.mocked(duckdb.queryQuestions).mockImplementation(async (_manifest, filters) => ({
      items: [
        {
          id: filters.keyword ? `search-${filters.keyword}` : 'explore-q1',
          disciplineCode: 'CH',
          disciplineName: 'Chemistry',
          topicCode: 'CH_01',
          topicName: 'Electrolytes',
          subtopic: '',
          leafTopic: '',
          ascpPath: '',
          bloomLevel: 'RE',
          difficulty: 0.5,
          questionType: 'MCQ',
          stem: 'Sample stem',
          options: ['A', 'B', 'C', 'D'],
          correctAnswer: 'A',
          explanation: '',
          sourceFile: '',
          sourceLine: 1,
          subsetTags: [],
        },
      ],
      questionRanges: {},
      total: filters.keyword ? 12 : 42,
      rawTotal: filters.keyword ? 12 : 42,
      elapsedMs: 5,
    }));

    const exploreFilters: FilterState = {
      ...DEFAULT_FILTERS,
      disciplines: ['CH'],
    };
    const searchFilters: FilterState = {
      ...DEFAULT_FILTERS,
      keyword: 'sodium',
    };
    const setExploreFilters = vi.fn();
    const setSearchFilters = vi.fn();
    const savedMarksById = new Map();
    const relevantMarkedIds: string[] = [];
    const requestedTopicCodes: string[] = [];
    const recordLoadTime = vi.fn();

    const { result, rerender } = renderHook(
      ({ activeSidebarMode }: { activeSidebarMode: 'explore' | 'search' }) => {
        const explore = useModeQueryData({
          mode: 'explore',
          manifest: MOCK_MANIFEST,
          activeView: 'explore',
          filters: exploreFilters,
          setModeFilters: setExploreFilters,
          savedMarksById,
          relevantMarkedIds,
          requestedTopicCodes,
          recordLoadTime,
        });
        const search = useModeQueryData({
          mode: 'search',
          manifest: MOCK_MANIFEST,
          activeView: 'explore',
          filters: searchFilters,
          setModeFilters: setSearchFilters,
          savedMarksById,
          relevantMarkedIds,
          requestedTopicCodes,
          recordLoadTime,
        });
        return { activeSidebarMode, explore, search };
      },
      { initialProps: { activeSidebarMode: 'explore' as 'explore' | 'search' } },
    );

    await waitFor(() => {
      expect(result.current.explore.totalCount).toBe(42);
      expect(result.current.search.totalCount).toBe(12);
    });

    const queryCallsAfterMount = vi.mocked(duckdb.queryQuestions).mock.calls.length;
    const bloomCallsAfterMount = vi.mocked(duckdb.queryAvailableBloomLevels).mock.calls.length;
    const bloomCountCallsAfterMount = vi.mocked(duckdb.queryBloomCounts).mock.calls.length;

    // Toggle sidebarMode back and forth; neither hook should re-query or lose state
    rerender({ activeSidebarMode: 'search' });
    rerender({ activeSidebarMode: 'explore' });

    expect(vi.mocked(duckdb.queryQuestions).mock.calls.length).toBe(queryCallsAfterMount);
    expect(vi.mocked(duckdb.queryAvailableBloomLevels).mock.calls.length).toBe(
      bloomCallsAfterMount,
    );
    expect(vi.mocked(duckdb.queryBloomCounts).mock.calls.length).toBe(
      bloomCountCallsAfterMount,
    );
    expect(result.current.explore.questions[0]?.id).toBe('explore-q1');
    expect(result.current.search.questions[0]?.id).toBe('search-sodium');
  });

  it('does not re-run queryQuestions when bloom reconciliation leaves bloomLevels and page unchanged (e.g. log restore)', async () => {
    vi.mocked(duckdb.queryQuestions).mockResolvedValue({
      items: [
        {
          id: 'search-sodium',
          disciplineCode: 'CH',
          disciplineName: 'Chemistry',
          topicCode: 'CH_01',
          topicName: 'Electrolytes',
          subtopic: '',
          leafTopic: '',
          ascpPath: '',
          bloomLevel: 'RE',
          difficulty: 0.5,
          questionType: 'MCQ',
          stem: 'Sample stem',
          options: ['A', 'B', 'C', 'D'],
          correctAnswer: 'A',
          explanation: '',
          sourceFile: '',
          sourceLine: 1,
          subsetTags: [],
        },
      ],
      questionRanges: {},
      total: 1,
      rawTotal: 1,
      elapsedMs: 5,
    });

    let resolveBloom!: (levels: string[]) => void;
    vi.mocked(duckdb.queryAvailableBloomLevels).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBloom = resolve;
        }),
    );

    const onInitialQueryStart = vi.fn();
    const savedMarksById = new Map();
    const relevantMarkedIds: string[] = [];
    const requestedTopicCodes: string[] = [];
    const recordLoadTime = vi.fn();

    const { result } = renderHook(() => {
      const [filters, setFilters] = useState<FilterState>({
        ...DEFAULT_FILTERS,
        keyword: 'sodium',
        bloomLevels: ['RE', 'UN'],
        page: 1,
      });
      return useModeQueryData({
        mode: 'search',
        manifest: MOCK_MANIFEST,
        activeView: 'explore',
        filters,
        setModeFilters: setFilters,
        savedMarksById,
        relevantMarkedIds,
        requestedTopicCodes,
        recordLoadTime,
        onInitialQueryStart,
      });
    });

    await waitFor(() => {
      expect(result.current.totalCount).toBe(1);
      expect(result.current.loading).toBe(false);
    });

    expect(vi.mocked(duckdb.queryQuestions)).toHaveBeenCalledTimes(1);
    expect(onInitialQueryStart).toHaveBeenCalledTimes(1);

    resolveBloom(['RE', 'UN']);

    await waitFor(() => {
      expect(result.current.availableBloomLevels).toEqual(['RE', 'UN']);
    });

    expect(vi.mocked(duckdb.queryQuestions)).toHaveBeenCalledTimes(1);
    expect(onInitialQueryStart).toHaveBeenCalledTimes(1);
  });
});
