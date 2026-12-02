import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertCircle,
  CheckCircle2,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  Database,
  ListFilter,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { FeedbackDrawer } from '@/components/FeedbackDrawer';
import {
  FilterSidebar,
  type SemanticBankCounts,
  type SemanticSearchHistoryEntry,
  type SidebarMode,
  TopicsFilterSummaryCard,
} from '@/components/FilterSidebar';
import { Navbar } from '@/components/Navbar';
import { PreBuiltQuizzesView } from '@/components/PreBuiltQuizzesView';
import { QuestionCard } from '@/components/QuestionCard';
import { QuestionErrataModal } from '@/components/QuestionErrataModal';
import { QuestionRemixModal } from '@/components/QuestionRemixModal';
import { QuizBuilderSidebar } from '@/components/QuizBuilderSidebar';
import { QuizManagerDrawer } from '@/components/QuizManagerDrawer';
import { SearchingPlaceholderList } from '@/components/SearchingPlaceholderList';
import { SemanticSearchLogModal } from '@/components/SemanticSearchLogModal';
import { SemanticSearchModal } from '@/components/SemanticSearchModal';
import { StudentPracticeView } from '@/components/StudentPracticeView';
import { OverflowBlurScrollArea } from '@/components/ui/OverflowBlurScrollArea';
import { TruncatedTextTooltip } from '@/components/ui/TruncatedTextTooltip';
import { Button, Card, Skeleton } from '@/components/ui/primitives';
import { getDataBaseUrl } from '@/config/dataSource';
import { getGitHubConfig } from '@/config/github';
import { useModeQueryData } from '@/hooks/useModeQueryData';
import type {
  QuestionRating,
  QuizWorkspaceRecord,
  RemixedQuestionRecord,
  SavedQuestionRecord,
} from '@/lib/db';
import { fetchQuestionsByIds } from '@/lib/duckdb';
import { fetchPrebuiltFromGist } from '@/lib/githubApi';
import {
  completeGitHubOAuthCallback,
  getGitHubSession,
  signOutGitHub,
  startGitHubOAuthFlow,
  type GitHubSession,
} from '@/lib/githubAuth';
import { VocabularyIndex } from '@/lib/fuzzySearch';
import type { HybridRankedItem } from '@/lib/hybridRanker';
import { fetchManifest, fetchPrebuiltCatalog, fetchVocabulary } from '@/lib/manifest';
import {
  parsePrebuiltLocationHash,
  type PrebuiltSharePayload,
} from '@/lib/prebuiltShare';
import {
  EMPTY_BANK_SELECTION,
  EMPTY_BLOOM_SELECTION,
  setSearchVocabulary,
} from '@/lib/queryBuilder';
import {
  addQuestionsToQuiz,
  buildMarkQueryConstraint,
  clearUnlockedSemanticSearchHistory,
  createQuiz,
  deleteSemanticSearchHistory,
  getActiveQuizId,
  getBackupStatus,
  listQuizzes,
  listSavedQuestions,
  listSemanticSearchHistory,
  removeQuestionFromQuiz,
  setActiveQuizId as persistActiveQuizId,
  updateQuestionMark,
  upsertSemanticSearchHistory,
  type BackupStatus,
} from '@/lib/quizStore';
import { deleteRemixedQuestion, listAllRemixes } from '@/lib/remixStore';
import { runHybridSemanticSearch } from '@/lib/semanticClient';
import { getAutoUnlockCachedShardIds } from '@/lib/shardCache';
import { buildQuestionRanges, type QuestionRange } from '@/lib/variantGrouping';
import {
  DEFAULT_FILTERS,
  type FilterState,
  type ManifestData,
  type QuestionRecord,
  type SortOption,
} from '@/types/question';

export function App(): React.ReactElement {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    }
    return 'light';
  });

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem('oer_theme', next);
      } catch {
        // Ignore storage errors in restricted contexts
      }
      return next;
    });
  }, []);

  const [manifest, setManifest] = useState<ManifestData | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [searchVocabulary, setSearchVocabularyState] = useState<VocabularyIndex | null>(null);

  const [activeView, setActiveView] = useState<'explore' | 'prebuilt' | 'practice'>(
    'explore',
  );
  const [quizManagerOpen, setQuizManagerOpen] = useState<boolean>(false);

  // Phase 4: Multi-Quiz & Marks State (IndexedDB)
  const [quizzes, setQuizzes] = useState<QuizWorkspaceRecord[]>([]);
  const [activeQuizId, setActiveQuizId] = useState<string | null>(null);
  const [savedMarksById, setSavedMarksById] = useState<Map<string, SavedQuestionRecord>>(
    () => new Map(),
  );
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);

  // Pre-Built & Practice Routing State
  const [sharedPrebuiltPayload, setSharedPrebuiltPayload] =
    useState<PrebuiltSharePayload | null>(null);
  const [sharedSourceUrl, setSharedSourceUrl] = useState<string | undefined>(undefined);
  const [prebuiltCatalogId, setPrebuiltCatalogId] = useState<string | null>(null);
  const [practiceSession, setPracticeSession] = useState<{
    title: string;
    subtitle?: string;
    questions: QuestionRecord[];
  } | null>(null);

  // Phase 5: GitHub Auth, Feedback Drawer & Errata Modal State
  const [githubSession, setGithubSession] = useState<GitHubSession | null>(null);
  const [githubAuthBusy, setGithubAuthBusy] = useState<boolean>(false);
  const [feedbackDrawerOpen, setFeedbackDrawerOpen] = useState<boolean>(false);
  const [errataQuestion, setErrataQuestion] = useState<QuestionRecord | null>(null);
  const [notice, setNotice] = useState<{ id: number; message: string; isError: boolean } | null>(
    null,
  );
  const noticeTimerRef = useRef<number | null>(null);

  // Explorer Query State (independent filter states for Explore vs Search modes)
  const [sidebarMode, setSidebarMode] = useState<'explore' | 'search'>('explore');
  const sidebarModeRef = useRef<SidebarMode>(sidebarMode);
  sidebarModeRef.current = sidebarMode;
  const [filtersByMode, setFiltersByMode] = useState<{
    explore: FilterState;
    search: FilterState;
  }>({
    explore: DEFAULT_FILTERS,
    search: DEFAULT_FILTERS,
  });
  const filters = filtersByMode[sidebarMode];
  const setExploreFilters = useCallback((updater: React.SetStateAction<FilterState>) => {
    setFiltersByMode((prev) => ({
      ...prev,
      explore: typeof updater === 'function' ? updater(prev.explore) : updater,
    }));
  }, []);
  const setSearchFilters = useCallback((updater: React.SetStateAction<FilterState>) => {
    setFiltersByMode((prev) => ({
      ...prev,
      search: typeof updater === 'function' ? updater(prev.search) : updater,
    }));
  }, []);
  const [avgLoadTimeMs, setAvgLoadTimeMs] = useState<number>(0);
  const [semanticLoadTimeMs, setSemanticLoadTimeMs] = useState<number | null>(null);
  const [searchRunId, setSearchRunId] = useState<number>(0);
  const [searchCompleteMs, setSearchCompleteMs] = useState<number | null>(null);
  const searchStartedAtRef = useRef<number | null>(null);
  const wasSearchingRef = useRef<boolean>(false);
  const loadTimeHistoryRef = useRef<Array<{ ts: number; ms: number }>>([]);
  const loadTimeTimerRef = useRef<number | null>(null);

  const refreshLoadTimeAvg = useCallback(() => {
    const cutoff = performance.now() - 2000;
    const recent = loadTimeHistoryRef.current.filter((entry) => entry.ts >= cutoff);
    loadTimeHistoryRef.current = recent;
    if (recent.length === 0) {
      setAvgLoadTimeMs(0);
      if (loadTimeTimerRef.current !== null) {
        window.clearInterval(loadTimeTimerRef.current);
        loadTimeTimerRef.current = null;
      }
      return;
    }
    const sorted = recent.map((entry) => entry.ms).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    setAvgLoadTimeMs(Math.round(median));
  }, []);

  const recordLoadTime = useCallback(
    (ms: number) => {
      loadTimeHistoryRef.current.push({ ts: performance.now(), ms });
      refreshLoadTimeAvg();
      if (loadTimeTimerRef.current === null) {
        loadTimeTimerRef.current = window.setInterval(refreshLoadTimeAvg, 100);
      }
    },
    [refreshLoadTimeAvg],
  );

  const resetLoadTimeHistory = useCallback(() => {
    loadTimeHistoryRef.current = [];
    if (loadTimeTimerRef.current !== null) {
      window.clearInterval(loadTimeTimerRef.current);
      loadTimeTimerRef.current = null;
    }
    setAvgLoadTimeMs(0);
  }, []);

  useEffect(() => {
    return () => {
      if (loadTimeTimerRef.current !== null) {
        window.clearInterval(loadTimeTimerRef.current);
        loadTimeTimerRef.current = null;
      }
    };
  }, []);
  const [semanticVisibleCount, setSemanticVisibleCount] = useState<number>(
    DEFAULT_FILTERS.pageSize,
  );
  const [requestedTopicCodes, setRequestedTopicCodes] = useState<string[]>([]);

  // Phase 3: Consent-gated multi-shard hybrid semantic search state
  const [semanticModalOpen, setSemanticModalOpen] = useState<boolean>(false);
  const [modalPreselectShards, setModalPreselectShards] = useState<string[] | null>(null);
  const [modalInitialPrompt, setModalInitialPrompt] = useState<string>('');
  const [activeSemanticShards, setActiveSemanticShards] = useState<string[]>([]);
  const [semanticPrompt, setSemanticPrompt] = useState<string>('');
  const [unfilteredSemanticResults, setUnfilteredSemanticResults] = useState<HybridRankedItem[]>([]);
  const [unfilteredSemanticRanges, setUnfilteredSemanticRanges] = useState<
    Record<string, QuestionRange>
  >({});
  const [semanticLoading, setSemanticLoading] = useState<boolean>(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const [semanticSearchHistory, setSemanticSearchHistory] = useState<
    SemanticSearchHistoryEntry[]
  >([]);
  const [semanticLogModalOpen, setSemanticLogModalOpen] = useState<boolean>(false);
  const [activeSemanticHistoryId, setActiveSemanticHistoryId] = useState<string | null>(null);
  const activeSemanticHistoryIdRef = useRef<string | null>(null);
  const activeKeywordHistoryIdRef = useRef<string | null>(null);
  const semanticSearchHistoryRef = useRef<SemanticSearchHistoryEntry[]>([]);
  useEffect(() => {
    semanticSearchHistoryRef.current = semanticSearchHistory;
  }, [semanticSearchHistory]);

  const [globalReveal, setGlobalReveal] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [quizSidebarCollapsed, setQuizSidebarCollapsed] = useState<boolean>(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);
  const [mobileQuizBuilderOpen, setMobileQuizBuilderOpen] = useState<boolean>(false);
  const [focusNewQuizCounter, setFocusNewQuizCounter] = useState<number>(0);
  const [remixesByParent, setRemixesByParent] = useState<Record<string, RemixedQuestionRecord[]>>({});
  const remixCountByParent = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [parentId, recs] of Object.entries(remixesByParent)) {
      if (recs.length > 0) {
        counts[parentId] = recs.length;
      }
    }
    return counts;
  }, [remixesByParent]);
  const [remixModalState, setRemixModalState] = useState<{
    sourceQuestion: QuestionRecord;
    parentQuestionId: string;
    editingRemix?: RemixedQuestionRecord;
  } | null>(null);

  const semanticSeqRef = useRef(0);
  const questionListRef = useRef<HTMLDivElement>(null);
  const questionCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const scrollTopByModeRef = useRef<Record<SidebarMode, number>>({ explore: 0, search: 0 });
  const prevSidebarModeRef = useRef<SidebarMode>(sidebarMode);
  const [focusedQuestionIdByMode, setFocusedQuestionIdByMode] = useState<
    Record<SidebarMode, string | null>
  >({ explore: null, search: null });
  const focusedQuestionId = focusedQuestionIdByMode[sidebarMode];
  const setFocusedQuestionId = useCallback(
    (updater: React.SetStateAction<string | null>) => {
      const mode = sidebarModeRef.current;
      setFocusedQuestionIdByMode((prev) => ({
        ...prev,
        [mode]: typeof updater === 'function' ? updater(prev[mode]) : updater,
      }));
    },
    [],
  );

  const hasSearchSemantic =
    semanticPrompt.trim().length > 0 && activeSemanticShards.length > 0;
  const isSemanticActive = sidebarMode === 'search' && hasSearchSemantic;

  const searchModeFilters = filtersByMode.search;

  const matchesSemanticBankScope = useCallback(
    (q: QuestionRecord) => {
      if (
        searchModeFilters.disciplines.includes(EMPTY_BANK_SELECTION) ||
        searchModeFilters.topicCodes.includes(EMPTY_BANK_SELECTION)
      ) {
        return false;
      }
      const hasBankSelection =
        searchModeFilters.disciplines.length > 0 ||
        searchModeFilters.topicCodes.length > 0 ||
        searchModeFilters.ascpPaths.length > 0;
      if (!hasBankSelection) return true;
      if (searchModeFilters.disciplines.includes(q.disciplineCode)) return true;
      if (searchModeFilters.topicCodes.includes(q.topicCode)) return true;
      if (
        q.ascpPath &&
        searchModeFilters.ascpPaths.some(
          (p) => q.ascpPath === p || q.ascpPath.startsWith(`${p} > `),
        )
      ) {
        return true;
      }
      return false;
    },
    [
      searchModeFilters.disciplines,
      searchModeFilters.topicCodes,
      searchModeFilters.ascpPaths,
    ],
  );

  const semanticBankScopedResults = useMemo(() => {
    if (!hasSearchSemantic) return [];
    return unfilteredSemanticResults.filter((item) => matchesSemanticBankScope(item.question));
  }, [hasSearchSemantic, unfilteredSemanticResults, matchesSemanticBankScope]);

  const semanticResults = useMemo(() => {
    if (!hasSearchSemantic) return [];
    if (searchModeFilters.bloomLevels.length === 0) return semanticBankScopedResults;
    if (searchModeFilters.bloomLevels.includes(EMPTY_BLOOM_SELECTION)) return [];
    const allowedBloom = new Set(searchModeFilters.bloomLevels);
    return semanticBankScopedResults.filter((item) => allowedBloom.has(item.question.bloomLevel));
  }, [hasSearchSemantic, semanticBankScopedResults, searchModeFilters.bloomLevels]);

  const semanticQuestionRanges = useMemo(() => {
    if (!hasSearchSemantic) return {};
    const ids: string[] = [];
    const counts: number[] = [];
    for (const item of semanticResults) {
      const id = item.question.id;
      const range = unfilteredSemanticRanges[id];
      const baseCount = range ? range.end - range.start + 1 : 1;
      ids.push(id);
      counts.push(baseCount + (remixCountByParent[id] ?? 0));
    }
    return buildQuestionRanges(ids, counts, 1);
  }, [hasSearchSemantic, semanticResults, unfilteredSemanticRanges, remixCountByParent]);

  const semanticRawTotal = useMemo(() => {
    if (!hasSearchSemantic) return 0;
    let total = 0;
    for (const item of semanticResults) {
      const range = semanticQuestionRanges[item.question.id];
      total += range ? range.end - range.start + 1 : 1;
    }
    return total;
  }, [hasSearchSemantic, semanticResults, semanticQuestionRanges]);

  const semanticBankCounts = useMemo<SemanticBankCounts | null>(() => {
    if (!hasSearchSemantic) return null;
    const byDiscipline = new Map<string, number>();
    const byTopicCode = new Map<string, number>();
    const byAscpPath = new Map<string, number>();
    for (const item of unfilteredSemanticResults) {
      const q = item.question;
      const range = unfilteredSemanticRanges[q.id];
      const count = range ? range.end - range.start + 1 : 1;
      if (q.disciplineCode) {
        byDiscipline.set(q.disciplineCode, (byDiscipline.get(q.disciplineCode) ?? 0) + count);
      }
      if (q.topicCode) {
        byTopicCode.set(q.topicCode, (byTopicCode.get(q.topicCode) ?? 0) + count);
      }
      if (q.ascpPath) {
        const segs = q.ascpPath
          .split(' > ')
          .map((s) => s.trim())
          .filter(Boolean);
        for (let i = 1; i <= segs.length; i++) {
          const prefix = segs.slice(0, i).join(' > ');
          byAscpPath.set(prefix, (byAscpPath.get(prefix) ?? 0) + count);
        }
      }
    }
    return { byDiscipline, byTopicCode, byAscpPath };
  }, [hasSearchSemantic, unfilteredSemanticResults, unfilteredSemanticRanges]);

  const { scopedSemanticShards, unloadedSelectedShards } = useMemo(() => {
    const hasBankSelection =
      searchModeFilters.disciplines.length > 0 ||
      searchModeFilters.topicCodes.length > 0 ||
      searchModeFilters.ascpPaths.length > 0;
    if (!manifest || !hasBankSelection) {
      return {
        scopedSemanticShards: activeSemanticShards,
        unloadedSelectedShards: [] as string[],
      };
    }
    const allowedDiscs = new Set(searchModeFilters.disciplines);
    const allowedTopics = new Set(searchModeFilters.topicCodes);
    const selectedBankShardIds = manifest.shards
      .filter(
        (s) =>
          allowedDiscs.has(s.disciplineCode) ||
          allowedTopics.has(s.topicCode) ||
          searchModeFilters.ascpPaths.some(
            (p) =>
              p === s.disciplineName ||
              p === `${s.disciplineName} > ${s.topicName}` ||
              p.startsWith(`${s.disciplineName} > ${s.topicName} > `),
          ),
      )
      .map((s) => s.shardId);
    const selectedSet = new Set(selectedBankShardIds);
    const activeSet = new Set(activeSemanticShards);
    return {
      scopedSemanticShards: activeSemanticShards.filter((id) => selectedSet.has(id)),
      unloadedSelectedShards: selectedBankShardIds.filter((id) => !activeSet.has(id)),
    };
  }, [
    manifest,
    activeSemanticShards,
    searchModeFilters.disciplines,
    searchModeFilters.topicCodes,
    searchModeFilters.ascpPaths,
  ]);

  const refreshWorkspace = useCallback(async (preferredActiveId?: string | null) => {
    const [quizList, storedActive, savedList, status, allRemixes, searchHistory] = await Promise.all([
      listQuizzes(),
      getActiveQuizId(),
      listSavedQuestions(),
      getBackupStatus(),
      listAllRemixes(),
      listSemanticSearchHistory(),
    ]);
    setQuizzes(quizList);
    setSemanticSearchHistory(searchHistory);
    const resolvedActive =
      preferredActiveId !== undefined
        ? preferredActiveId
        : quizList.some((q) => q.id === storedActive)
          ? storedActive
          : (quizList[0]?.id ?? null);
    setActiveQuizId(resolvedActive);
    setSavedMarksById(new Map(savedList.map((s) => [s.questionId, s])));
    setBackupStatus(status);

    const grouped: Record<string, RemixedQuestionRecord[]> = {};
    for (const rec of allRemixes) {
      if (!grouped[rec.parentQuestionId]) {
        grouped[rec.parentQuestionId] = [];
      }
      grouped[rec.parentQuestionId].push(rec);
    }
    setRemixesByParent(grouped);
  }, []);

  useEffect(() => {
    refreshWorkspace().catch(() => {});
  }, [refreshWorkspace]);

  useEffect(() => {
    let active = true;
    fetchManifest()
      .then((data) => {
        if (active) {
          setManifest(data);
          setManifestError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setManifestError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!manifest) return;
    let active = true;
    getAutoUnlockCachedShardIds(manifest)
      .then((cachedIds) => {
        if (!active || cachedIds.length === 0) return;
        setActiveSemanticShards((prev) => (prev.length === 0 ? cachedIds : prev));
      })
      .catch(() => {});
    fetchVocabulary(manifest)
      .then((entries) => {
        if (!active) return;
        const idx = new VocabularyIndex(entries);
        setSearchVocabulary(idx);
        setSearchVocabularyState(idx);
      })
      .catch(() => {
        // Gracefully fall back to exact matching if vocabulary.json is unavailable
      });
    return () => {
      active = false;
    };
  }, [manifest]);

  const showNotice = useCallback((msg: string) => {
    const trimmed = msg.trim();
    if (!trimmed) return;
    const isError =
      /\b(error|failed|unable|mismatch|invalid|not configured|denied|expired)\b/i.test(trimmed);
    setNotice({ id: Date.now(), message: trimmed, isError });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 6000);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const hasOAuthParams = Boolean(search && (search.includes('code=') || search.includes('error=')));
    if (hasOAuthParams) {
      setGithubAuthBusy(true);
    }
    (async () => {
      try {
        const oauthRes = await completeGitHubOAuthCallback();
        if (!active) return;
        if (oauthRes.handled) {
          if (oauthRes.session) {
            setGithubSession(oauthRes.session);
            showNotice(`Signed in with GitHub as @${oauthRes.session.username}.`);
          } else if (oauthRes.error) {
            showNotice(oauthRes.error);
          }
          return;
        }
        const existing = await getGitHubSession();
        if (active && existing) {
          setGithubSession(existing);
        }
      } finally {
        if (active && hasOAuthParams) {
          setGithubAuthBusy(false);
        }
      }
    })().catch(() => {
      if (active) setGithubAuthBusy(false);
    });
    return () => {
      active = false;
    };
  }, [showNotice]);

  // Resolve #prebuilt=... deep links on mount and hashchange
  useEffect(() => {
    if (!manifest) return;
    const handleHash = async () => {
      const parsed = parsePrebuiltLocationHash(window.location.hash);
      if (!parsed) return;

      if (parsed.kind === 'lz' && parsed.payload) {
        if (parsed.mode === 'practice') {
          const qs = await fetchQuestionsByIds(manifest, parsed.payload.questionIds);
          setPracticeSession({
            title: parsed.payload.title,
            subtitle: parsed.payload.description,
            questions: qs,
          });
          setActiveView('practice');
        } else {
          setSharedPrebuiltPayload(parsed.payload);
          setSharedSourceUrl(window.location.href);
          setActiveView('prebuilt');
        }
      } else if (parsed.kind === 'catalog' && parsed.refId) {
        const catalog = await fetchPrebuiltCatalog(manifest);
        const found = catalog.find((c) => c.id === parsed.refId);
        if (found) {
          if (parsed.mode === 'practice') {
            const qs = await fetchQuestionsByIds(manifest, found.questionIds);
            setPracticeSession({
              title: found.title,
              subtitle: found.description,
              questions: qs,
            });
            setActiveView('practice');
          } else {
            setPrebuiltCatalogId(found.id);
            setActiveView('prebuilt');
          }
        }
      } else if (parsed.kind === 'gist' && parsed.refId) {
        try {
          const gistPayload = await fetchPrebuiltFromGist(parsed.refId);
          if (parsed.mode === 'practice') {
            const qs = await fetchQuestionsByIds(manifest, gistPayload.questionIds);
            setPracticeSession({
              title: gistPayload.title,
              subtitle: gistPayload.description,
              questions: qs,
            });
            setActiveView('practice');
          } else {
            setSharedPrebuiltPayload(gistPayload);
            setSharedSourceUrl(window.location.href);
            setActiveView('prebuilt');
          }
        } catch (err) {
          showNotice(
            err instanceof Error
              ? `Failed to load Pre-Built Gist: ${err.message}`
              : 'Failed to load Pre-Built Gist.',
          );
        }
      }
    };

    handleHash().catch(() => {});
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, [manifest, showNotice]);

  const relevantMarkedIds = useMemo(() => {
    const ids: string[] = [];
    for (const [id, rec] of savedMarksById.entries()) {
      if (rec.rating === 'good' || rec.rating === 'bad' || rec.personalNote.trim().length > 0) {
        ids.push(id);
      }
    }
    return ids;
  }, [savedMarksById]);

  const handleExploreInitialQueryStart = useCallback(() => {
    scrollTopByModeRef.current.explore = 0;
    if (sidebarModeRef.current === 'explore') {
      questionListRef.current?.scrollTo({ top: 0 });
    }
  }, []);

  const handleSearchInitialQueryStart = useCallback(() => {
    scrollTopByModeRef.current.search = 0;
    resetLoadTimeHistory();
    searchStartedAtRef.current = performance.now();
    setSearchCompleteMs(null);
    setSearchRunId((prev) => prev + 1);
    if (sidebarModeRef.current === 'search') {
      questionListRef.current?.scrollTo({ top: 0 });
    }
  }, [resetLoadTimeHistory]);

  const handleKeywordQuerySuccess = useCallback(
    (rawTotal: number, trimmedKeyword: string, snapshotFilters: FilterState) => {
      const currentKwId = activeKeywordHistoryIdRef.current;
      const existingKw = currentKwId
        ? semanticSearchHistoryRef.current.find((entry) => entry.id === currentKwId)
        : undefined;
      if (existingKw && existingKw.prompt === trimmedKeyword && !existingKw.locked) {
        const updated: SemanticSearchHistoryEntry = {
          ...existingKw,
          kind: 'keyword',
          prompt: trimmedKeyword,
          resultCount: rawTotal,
          filters: snapshotFilters,
          timestamp: Date.now(),
        };
        activeSemanticHistoryIdRef.current = existingKw.id;
        setActiveSemanticHistoryId(existingKw.id);
        setSemanticSearchHistory((prev) =>
          prev.map((entry) => (entry.id === existingKw.id ? updated : entry)),
        );
        upsertSemanticSearchHistory(updated).catch(() => {});
      } else if (!existingKw || existingKw.prompt !== trimmedKeyword) {
        const newId = `kw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const created: SemanticSearchHistoryEntry = {
          id: newId,
          kind: 'keyword',
          prompt: trimmedKeyword,
          resultCount: rawTotal,
          filters: snapshotFilters,
          activeSemanticShards: [],
          timestamp: Date.now(),
        };
        activeKeywordHistoryIdRef.current = newId;
        activeSemanticHistoryIdRef.current = newId;
        setActiveSemanticHistoryId(newId);
        setSemanticSearchHistory((prev) => [created, ...prev]);
        upsertSemanticSearchHistory(created).catch(() => {});
      }
    },
    [],
  );

  const handleKeywordQueryCleared = useCallback(() => {
    activeKeywordHistoryIdRef.current = null;
    const activeEntry = activeSemanticHistoryIdRef.current
      ? semanticSearchHistoryRef.current.find((e) => e.id === activeSemanticHistoryIdRef.current)
      : undefined;
    if (activeEntry?.kind === 'keyword') {
      activeSemanticHistoryIdRef.current = null;
      setActiveSemanticHistoryId(null);
    }
  }, []);

  const exploreQueryData = useModeQueryData({
    mode: 'explore',
    manifest,
    activeView,
    filters: filtersByMode.explore,
    setModeFilters: setExploreFilters,
    savedMarksById,
    relevantMarkedIds,
    requestedTopicCodes,
    recordLoadTime,
    onInitialQueryStart: handleExploreInitialQueryStart,
    remixCountByParent,
  });

  const searchQueryData = useModeQueryData({
    mode: 'search',
    manifest,
    activeView,
    filters: filtersByMode.search,
    setModeFilters: setSearchFilters,
    savedMarksById,
    relevantMarkedIds,
    requestedTopicCodes,
    recordLoadTime,
    onInitialQueryStart: handleSearchInitialQueryStart,
    onKeywordQuerySuccess: handleKeywordQuerySuccess,
    onKeywordQueryCleared: handleKeywordQueryCleared,
    hasSearchSemantic,
    semanticBankScopedResults,
    semanticResults,
    unfilteredSemanticRanges,
    scopedSemanticShards,
    remixCountByParent,
  });

  const activeModeData = sidebarMode === 'explore' ? exploreQueryData : searchQueryData;
  const {
    questions,
    questionRanges,
    totalCount,
    rawTotalCount,
    loading,
    loadingMore,
    queryError,
    keywordLoadTimeMs,
    ascpPathFacets,
    facetsLoading,
    availableBloomLevels,
    bloomCounts,
    markCounts,
    hasSearchKeyword,
    showTopicSelectionPrompt,
    loadedQuestionCount,
  } = activeModeData;

  const searchMarkConstraint = useMemo(
    () => buildMarkQueryConstraint(searchModeFilters.marks, savedMarksById),
    [searchModeFilters.marks, savedMarksById],
  );

  const effectiveSearchFilters = useMemo(
    () => ({ ...searchModeFilters, markConstraint: searchMarkConstraint }),
    [searchModeFilters, searchMarkConstraint],
  );

  const semanticBaseFilterKey = useMemo(
    () =>
      JSON.stringify({
        subtopics: searchModeFilters.subtopics,
        leafTopics: searchModeFilters.leafTopics,
        difficultyMin: searchModeFilters.difficultyMin,
        difficultyMax: searchModeFilters.difficultyMax,
        subsetTags: searchModeFilters.subsetTags,
        questionTypes: searchModeFilters.questionTypes,
        marks: searchModeFilters.marks,
        markConstraint: searchMarkConstraint,
      }),
    [searchModeFilters, searchMarkConstraint],
  );

  useEffect(() => {
    if (!manifest || !hasSearchSemantic) {
      semanticSeqRef.current += 1;
      searchStartedAtRef.current = null;
      setSearchCompleteMs(null);
      setUnfilteredSemanticResults([]);
      setUnfilteredSemanticRanges({});
      setSemanticLoadTimeMs(null);
      return;
    }
    const seq = ++semanticSeqRef.current;
    resetLoadTimeHistory();
    searchStartedAtRef.current = performance.now();
    setSearchCompleteMs(null);
    setSearchRunId((prev) => prev + 1);
    setUnfilteredSemanticResults([]);
    setUnfilteredSemanticRanges({});
    setSemanticLoadTimeMs(null);
    setSemanticLoading(true);
    setSemanticError(null);

    const unfilteredFilters: FilterState = {
      ...effectiveSearchFilters,
      disciplines: [],
      topicCodes: [],
      ascpPaths: [],
      bloomLevels: [],
    };

    runHybridSemanticSearch(manifest, semanticPrompt, activeSemanticShards, unfilteredFilters)
      .then((out) => {
        if (seq !== semanticSeqRef.current) return;
        setUnfilteredSemanticResults(out.items);
        setUnfilteredSemanticRanges(out.questionRanges);
        setSemanticVisibleCount(DEFAULT_FILTERS.pageSize);
        scrollTopByModeRef.current.search = 0;
        if (sidebarModeRef.current === 'search') {
          questionListRef.current?.scrollTo({ top: 0 });
        }
        recordLoadTime(out.totalMs);
        setSemanticLoadTimeMs(out.totalMs);
        setSemanticLoading(false);
      })
      .catch((err: unknown) => {
        if (seq !== semanticSeqRef.current) return;
        setSemanticLoadTimeMs(null);
        setSemanticError(err instanceof Error ? err.message : String(err));
        setSemanticLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, hasSearchSemantic, semanticPrompt, activeSemanticShards, semanticBaseFilterKey]);

  useEffect(() => {
    if (!manifest || !hasSearchSemantic || semanticLoading) return;
    const resultCount = Math.max(semanticRawTotal, semanticResults.length);
    const snapshotFilters: FilterState = {
      ...searchModeFilters,
      disciplines: [...searchModeFilters.disciplines],
      topicCodes: [...searchModeFilters.topicCodes],
      subtopics: [...searchModeFilters.subtopics],
      leafTopics: [...searchModeFilters.leafTopics],
      ascpPaths: [...searchModeFilters.ascpPaths],
      bloomLevels: [...searchModeFilters.bloomLevels],
      subsetTags: [...searchModeFilters.subsetTags],
      questionTypes: [...searchModeFilters.questionTypes],
      marks: [...searchModeFilters.marks],
      markConstraint: searchModeFilters.markConstraint
        ? {
            ...searchModeFilters.markConstraint,
            includeIds: searchModeFilters.markConstraint.includeIds
              ? [...searchModeFilters.markConstraint.includeIds]
              : undefined,
            allMarkedIds: searchModeFilters.markConstraint.allMarkedIds
              ? [...searchModeFilters.markConstraint.allMarkedIds]
              : undefined,
            excludeIds: searchModeFilters.markConstraint.excludeIds
              ? [...searchModeFilters.markConstraint.excludeIds]
              : undefined,
          }
        : undefined,
    };
    const currentId = activeSemanticHistoryIdRef.current;
    const existing = currentId
      ? semanticSearchHistoryRef.current.find((entry) => entry.id === currentId)
      : undefined;
    if (existing && !existing.locked) {
      const updated: SemanticSearchHistoryEntry = {
        ...existing,
        resultCount,
        filters: snapshotFilters,
        activeSemanticShards: [...activeSemanticShards],
        timestamp: Date.now(),
      };
      setSemanticSearchHistory((prev) =>
        prev.map((entry) => (entry.id === existing.id ? updated : entry)),
      );
      upsertSemanticSearchHistory(updated).catch(() => {});
    } else if (!existing) {
      const newId = `sem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const created: SemanticSearchHistoryEntry = {
        id: newId,
        kind: 'semantic',
        prompt: semanticPrompt.trim(),
        resultCount,
        filters: snapshotFilters,
        activeSemanticShards: [...activeSemanticShards],
        timestamp: Date.now(),
      };
      activeSemanticHistoryIdRef.current = newId;
      setActiveSemanticHistoryId(newId);
      setSemanticSearchHistory((prev) => [created, ...prev]);
      upsertSemanticSearchHistory(created).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    manifest,
    hasSearchSemantic,
    semanticLoading,
    semanticPrompt,
    semanticResults,
    semanticRawTotal,
    activeSemanticShards,
    searchModeFilters.disciplines,
    searchModeFilters.topicCodes,
    searchModeFilters.ascpPaths,
    searchModeFilters.bloomLevels,
    searchModeFilters.difficultyMin,
    searchModeFilters.difficultyMax,
    searchModeFilters.questionTypes,
    searchModeFilters.subsetTags,
    searchModeFilters.marks,
    searchModeFilters.markConstraint,
  ]);

  const ensureTopicFacets = useCallback((codes: string[]) => {
    setRequestedTopicCodes((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const c of codes) {
        if (c && !next.has(c)) {
          next.add(c);
          changed = true;
        }
      }
      return changed ? Array.from(next) : prev;
    });
  }, []);

  const applyModeFilterPatch = useCallback(
    (
      prev: Record<SidebarMode, FilterState>,
      targetMode: SidebarMode,
      patch: Partial<FilterState>,
    ): Record<SidebarMode, FilterState> => ({
      ...prev,
      [targetMode]: { ...prev[targetMode], ...patch },
    }),
    [],
  );

  const updateExploreFilters = useCallback(
    (patch: Partial<FilterState>) => {
      setFiltersByMode((prev) => applyModeFilterPatch(prev, 'explore', patch));
    },
    [applyModeFilterPatch],
  );

  const updateSearchFilters = useCallback(
    (patch: Partial<FilterState>) => {
      if (typeof patch.keyword === 'string' && patch.keyword.trim().length > 0) {
        activeSemanticHistoryIdRef.current = null;
        setActiveSemanticHistoryId(null);
        setSemanticPrompt('');
        setUnfilteredSemanticResults([]);
        setUnfilteredSemanticRanges({});
      }
      setFiltersByMode((prev) => applyModeFilterPatch(prev, 'search', patch));
    },
    [applyModeFilterPatch],
  );

  const updateFilters = useCallback(
    (patch: Partial<FilterState>) => {
      if (
        sidebarMode === 'search' &&
        typeof patch.keyword === 'string' &&
        patch.keyword.trim().length > 0
      ) {
        activeSemanticHistoryIdRef.current = null;
        setActiveSemanticHistoryId(null);
        setSemanticPrompt('');
        setUnfilteredSemanticResults([]);
        setUnfilteredSemanticRanges({});
      }
      setFiltersByMode((prev) => applyModeFilterPatch(prev, sidebarMode, patch));
    },
    [applyModeFilterPatch, sidebarMode],
  );

  const resetFilters = useCallback(() => {
    setFiltersByMode((prev) => applyModeFilterPatch(prev, sidebarMode, DEFAULT_FILTERS));
    if (sidebarMode === 'search') {
      activeKeywordHistoryIdRef.current = null;
      activeSemanticHistoryIdRef.current = null;
      setActiveSemanticHistoryId(null);
      setSemanticPrompt('');
      setUnfilteredSemanticResults([]);
      setUnfilteredSemanticRanges({});
    }
  }, [applyModeFilterPatch, sidebarMode]);

  const handleClearKeywordSearch = useCallback(() => {
    activeKeywordHistoryIdRef.current = null;
    activeSemanticHistoryIdRef.current = null;
    setActiveSemanticHistoryId(null);
    setFiltersByMode((prev) => applyModeFilterPatch(prev, 'search', DEFAULT_FILTERS));
  }, [applyModeFilterPatch]);

  const handleSubmitSemanticPrompt = useCallback(
    (prompt: string) => {
      activeKeywordHistoryIdRef.current = null;
      activeSemanticHistoryIdRef.current = null;
      setActiveSemanticHistoryId(null);
      setSemanticPrompt(prompt);
      updateSearchFilters({
        keyword: '',
        disciplines: [],
        topicCodes: [],
        ascpPaths: [],
        subtopics: [],
        leafTopics: [],
        bloomLevels: [],
        page: 1,
      });
    },
    [updateSearchFilters],
  );

  const handleClearSemanticPrompt = useCallback(() => {
    activeSemanticHistoryIdRef.current = null;
    setActiveSemanticHistoryId(null);
    setSemanticPrompt('');
    setUnfilteredSemanticResults([]);
    setUnfilteredSemanticRanges({});
    setFiltersByMode((prev) => applyModeFilterPatch(prev, 'search', DEFAULT_FILTERS));
  }, [applyModeFilterPatch]);

  const handleRestoreSemanticHistory = useCallback(
    (entryId: string) => {
      const entry = semanticSearchHistory.find((item) => item.id === entryId);
      if (!entry) return;
      activeSemanticHistoryIdRef.current = entry.id;
      setActiveSemanticHistoryId(entry.id);
      setActiveView('explore');
      setSidebarMode('search');
      if (entry.kind === 'keyword') {
        activeKeywordHistoryIdRef.current = entry.id;
        setSemanticPrompt('');
        setUnfilteredSemanticResults([]);
        setUnfilteredSemanticRanges({});
        setFiltersByMode((prev) =>
          applyModeFilterPatch(prev, 'search', {
            ...DEFAULT_FILTERS,
            ...entry.filters,
            keyword: entry.prompt,
            page: 1,
          }),
        );
      } else {
        activeKeywordHistoryIdRef.current = null;
        setSemanticPrompt(entry.prompt);
        setFiltersByMode((prev) =>
          applyModeFilterPatch(prev, 'search', {
            ...DEFAULT_FILTERS,
            ...entry.filters,
            keyword: '',
            page: 1,
          }),
        );
      }
    },
    [applyModeFilterPatch, semanticSearchHistory],
  );

  const handleToggleSemanticLock = useCallback((entryId: string) => {
    setSemanticSearchHistory((prev) =>
      prev.map((entry) => {
        if (entry.id !== entryId) return entry;
        const updated = { ...entry, locked: !entry.locked };
        upsertSemanticSearchHistory(updated).catch(() => {});
        return updated;
      }),
    );
  }, []);

  const handleDeleteSemanticHistory = useCallback((entryId: string) => {
    const target = semanticSearchHistoryRef.current.find((e) => e.id === entryId);
    if (target?.locked) return;
    setSemanticSearchHistory((prev) => prev.filter((entry) => entry.id !== entryId));
    if (activeKeywordHistoryIdRef.current === entryId) {
      activeKeywordHistoryIdRef.current = null;
    }
    if (activeSemanticHistoryIdRef.current === entryId) {
      activeSemanticHistoryIdRef.current = null;
      setActiveSemanticHistoryId(null);
    }
    deleteSemanticSearchHistory(entryId).catch(() => {});
  }, []);

  const handleClearUnlockedSemanticHistory = useCallback(() => {
    setSemanticSearchHistory((prev) => prev.filter((entry) => Boolean(entry.locked)));
    const activeKwEntry = activeKeywordHistoryIdRef.current
      ? semanticSearchHistoryRef.current.find((e) => e.id === activeKeywordHistoryIdRef.current)
      : undefined;
    if (activeKwEntry && !activeKwEntry.locked) {
      activeKeywordHistoryIdRef.current = null;
    }
    const activeEntry = activeSemanticHistoryIdRef.current
      ? semanticSearchHistoryRef.current.find((e) => e.id === activeSemanticHistoryIdRef.current)
      : undefined;
    if (activeEntry && !activeEntry.locked) {
      activeSemanticHistoryIdRef.current = null;
      setActiveSemanticHistoryId(null);
    }
    clearUnlockedSemanticSearchHistory().catch(() => {});
  }, []);

  const handleToggleSemanticQuizLink = useCallback((entryId: string, quizId: string) => {
    setSemanticSearchHistory((prev) =>
      prev.map((entry) => {
        if (entry.id !== entryId) return entry;
        const current = entry.linkedQuizIds ?? [];
        const nextLinked = current.includes(quizId)
          ? current.filter((id) => id !== quizId)
          : [...current, quizId];
        const updated = { ...entry, linkedQuizIds: nextLinked };
        upsertSemanticSearchHistory(updated).catch(() => {});
        return updated;
      }),
    );
  }, []);

  const handleUpdateSemanticNote = useCallback((entryId: string, note: string) => {
    setSemanticSearchHistory((prev) =>
      prev.map((entry) => {
        if (entry.id !== entryId) return entry;
        const updated = { ...entry, note: note || undefined };
        upsertSemanticSearchHistory(updated).catch(() => {});
        return updated;
      }),
    );
  }, []);

  const openSemanticModal = useCallback(
    (preselect?: string[], promptHint?: string) => {
      setModalPreselectShards(preselect ?? null);
      setModalInitialPrompt(promptHint ?? semanticPrompt);
      setSemanticModalOpen(true);
    },
    [semanticPrompt],
  );

  const activeQuiz = useMemo(
    () => quizzes.find((q) => q.id === activeQuizId) ?? quizzes[0] ?? null,
    [quizzes, activeQuizId],
  );

  const handleSelectActiveQuiz = useCallback(
    async (quizId: string) => {
      await persistActiveQuizId(quizId);
      setActiveQuizId(quizId);
    },
    [],
  );

  const handleAddToQuiz = useCallback(
    async (quizId: string, questionId: string) => {
      const target = quizzes.find((q) => q.id === quizId);
      const res = await addQuestionsToQuiz(quizId, [questionId]);
      await refreshWorkspace(quizId);
      if (res.addedCount > 0) {
        showNotice(`Added question to "${target?.name ?? 'Quiz'}".`);
      } else {
        showNotice(`Question is already in "${target?.name ?? 'Quiz'}".`);
      }
    },
    [quizzes, refreshWorkspace, showNotice],
  );

  const handleRemoveFromQuiz = useCallback(
    async (quizId: string, questionId: string) => {
      const target = quizzes.find((q) => q.id === quizId);
      await removeQuestionFromQuiz(quizId, questionId);
      await refreshWorkspace(quizId);
      showNotice(`Removed question from "${target?.name ?? 'Quiz'}".`);
    },
    [quizzes, refreshWorkspace, showNotice],
  );

  const handleQuickCreateAndAdd = useCallback(
    async (questionId: string) => {
      const created = await createQuiz('My Quiz 1', '', {
        questionIds: [questionId],
        activate: true,
      });
      await refreshWorkspace(created.id);
      showNotice(
        `Created "${created.name}" and added question. Open My Quizzes to rename, export, or create more.`,
      );
    },
    [refreshWorkspace, showNotice],
  );

  const handleUpdateMark = useCallback(
    async (
      questionId: string,
      patch: { rating?: QuestionRating | null; personalNote?: string },
    ) => {
      const updated = await updateQuestionMark(questionId, patch);
      setSavedMarksById((prev) => {
        const next = new Map(prev);
        if (updated) {
          next.set(questionId, updated);
        } else {
          next.delete(questionId);
        }
        return next;
      });
      await refreshWorkspace();
    },
    [refreshWorkspace],
  );

  const displayedTotal = isSemanticActive ? semanticResults.length : totalCount;
  const displayedSelectedCount = isSemanticActive
    ? Math.max(semanticRawTotal, semanticResults.length)
    : rawTotalCount;
  const displayedItems = useMemo(() => {
    if (isSemanticActive) {
      return semanticResults.slice(0, semanticVisibleCount).map((item) => ({
        question: item.question,
        semanticMatch: {
          semanticScore: item.semanticScore,
          keywordMatched: item.keywordMatched,
        },
      }));
    }
    return questions.map((question) => ({
      question,
      semanticMatch: undefined,
    }));
  }, [isSemanticActive, semanticResults, semanticVisibleCount, questions]);

  useLayoutEffect(() => {
    if (prevSidebarModeRef.current === sidebarMode) return;
    prevSidebarModeRef.current = sidebarMode;
    const container = questionListRef.current;
    if (!container) return;
    container.scrollTop = scrollTopByModeRef.current[sidebarMode];
  }, [sidebarMode]);

  useEffect(() => {
    if (showTopicSelectionPrompt || displayedItems.length === 0) {
      setFocusedQuestionId(null);
      return;
    }
    if (displayedItems.length === 1) {
      setFocusedQuestionId(displayedItems[0].question.id);
      return;
    }

    const container = questionListRef.current;
    if (!container) {
      setFocusedQuestionId(displayedItems[0].question.id);
      return;
    }

    const computeFocusedQuestion = () => {
      const { scrollTop, clientHeight, scrollHeight } = container;
      if (scrollHeight > clientHeight) {
        if (scrollTop <= 2) {
          setFocusedQuestionId((prev) =>
            prev === displayedItems[0].question.id ? prev : displayedItems[0].question.id,
          );
          return;
        }
        if (scrollTop + clientHeight >= scrollHeight - 2) {
          const lastId = displayedItems[displayedItems.length - 1].question.id;
          setFocusedQuestionId((prev) => (prev === lastId ? prev : lastId));
          return;
        }
      }

      const containerRect = container.getBoundingClientRect();
      const containerCenter = (containerRect.top + containerRect.bottom) / 2;

      let bestId = displayedItems[0].question.id;
      let bestVisible = -1;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (const { question } of displayedItems) {
        const el = questionCardRefs.current.get(question.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const visibleHeight = Math.max(
          0,
          Math.min(rect.bottom, containerRect.bottom) - Math.max(rect.top, containerRect.top),
        );
        const centerDistance = Math.abs((rect.top + rect.bottom) / 2 - containerCenter);

        if (
          visibleHeight > bestVisible + 1 ||
          (Math.abs(visibleHeight - bestVisible) <= 1 && centerDistance < bestDistance)
        ) {
          bestId = question.id;
          bestVisible = visibleHeight;
          bestDistance = centerDistance;
        }
      }

      setFocusedQuestionId((prev) => (prev === bestId ? prev : bestId));
    };

    let rafId: number | null = null;
    const handleScroll = () => {
      scrollTopByModeRef.current[sidebarModeRef.current] = container.scrollTop;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        computeFocusedQuestion();
      });
    };
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        computeFocusedQuestion();
      });
    };

    computeFocusedQuestion();
    container.addEventListener('scroll', handleScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleUpdate);
      resizeObserver.observe(container);
    } else {
      window.addEventListener('resize', scheduleUpdate);
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      container.removeEventListener('scroll', handleScroll);
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener('resize', scheduleUpdate);
      }
    };
  }, [displayedItems, showTopicSelectionPrompt, setFocusedQuestionId]);

  const isBusy = isSemanticActive ? semanticLoading : loading;
  const isSearchSearching = isSemanticActive
    ? semanticLoading
    : hasSearchKeyword && loading;
  const [searchElapsedMs, setSearchElapsedMs] = useState<number>(0);

  useEffect(() => {
    const hasCompletedQuery = isSemanticActive
      ? semanticLoadTimeMs !== null
      : hasSearchKeyword && keywordLoadTimeMs !== null;

    if (!isSearchSearching) {
      if (wasSearchingRef.current && hasCompletedQuery && searchStartedAtRef.current !== null) {
        setSearchCompleteMs(performance.now() - searchStartedAtRef.current);
      } else if (!isSemanticActive && !hasSearchKeyword) {
        searchStartedAtRef.current = null;
        setSearchCompleteMs(null);
      }
      wasSearchingRef.current = false;
      setSearchElapsedMs(0);
      return;
    }

    wasSearchingRef.current = true;
    const startedAt = searchStartedAtRef.current ?? performance.now();
    searchStartedAtRef.current = startedAt;
    setSearchElapsedMs(performance.now() - startedAt);
    const intervalId = window.setInterval(() => {
      setSearchElapsedMs(performance.now() - startedAt);
    }, 10);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [
    isSearchSearching,
    searchRunId,
    isSemanticActive,
    hasSearchKeyword,
    semanticLoadTimeMs,
    keywordLoadTimeMs,
  ]);
  const hasMore = isSemanticActive
    ? semanticVisibleCount < semanticResults.length
    : questions.length < totalCount;

  const rowVirtualizer = useVirtualizer({
    count: displayedItems.length,
    getScrollElement: () => questionListRef.current,
    estimateSize: () => 340,
    overscan: 4,
    gap: 16,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const lastVirtualIndex =
    virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;

  useEffect(() => {
    if (showTopicSelectionPrompt || activeView !== 'explore') return;
    if (!hasMore || isBusy || loadingMore) return;
    if (lastVirtualIndex < 0 || lastVirtualIndex < displayedItems.length - 5) return;

    if (isSemanticActive) {
      setSemanticVisibleCount((prev) =>
        Math.min(semanticResults.length, prev + DEFAULT_FILTERS.pageSize),
      );
      return;
    }

    const setActiveFilters = sidebarMode === 'explore' ? setExploreFilters : setSearchFilters;
    setActiveFilters((prev) => ({ ...prev, page: prev.page + 1 }));
  }, [
    showTopicSelectionPrompt,
    activeView,
    hasMore,
    isBusy,
    loadingMore,
    lastVirtualIndex,
    displayedItems.length,
    isSemanticActive,
    semanticResults.length,
    sidebarMode,
    setExploreFilters,
    setSearchFilters,
  ]);

  if (manifestError) {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex flex-col">
        <Navbar
          manifest={null}
          activeView="explore"
          activeSemanticShardCount={0}
          quizCount={quizzes.length}
          activeQuizQuestionCount={activeQuiz?.questionIds.length ?? 0}
          backupStatus={backupStatus}
          githubSession={githubSession}
          githubAuthBusy={githubAuthBusy}
          githubUsername={githubSession?.username ?? null}
          theme={theme}
          onToggleTheme={toggleTheme}
          onSelectView={() => {}}
          onOpenSemanticModal={() => {}}
          onOpenQuizManager={() => setQuizManagerOpen(true)}
          onOpenFeedback={() => setFeedbackDrawerOpen(true)}
          onGitHubLogin={() => {
            if (githubSession) {
              setFeedbackDrawerOpen(true);
              return;
            }
            if (getGitHubConfig().isOAuthConfigured) {
              try {
                startGitHubOAuthFlow();
              } catch (err: unknown) {
                showNotice(
                  err instanceof Error ? err.message : 'Unable to start GitHub OAuth flow.',
                );
                setFeedbackDrawerOpen(true);
              }
            } else {
              setFeedbackDrawerOpen(true);
            }
          }}
          onGitHubLogout={() => {
            void signOutGitHub();
            setGithubSession(null);
            showNotice('Signed out of GitHub.');
          }}
          onNotice={showNotice}
        />
        <main className="mx-auto max-w-2xl px-4 py-16">
          <Card className="p-6 border-rose-200 bg-rose-50/60">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-2 text-sm text-rose-950">
                <h2 className="font-semibold">Unable to connect to Question Bank Data Source</h2>
                <p className="text-rose-800">{manifestError}</p>
                <p className="text-xs text-rose-800">
                  Data Base URL: <code className="font-mono">{getDataBaseUrl()}</code>
                </p>
                <p className="text-xs text-rose-800">
                  For local testing, run{' '}
                  <code className="rounded bg-rose-100 px-1.5 py-0.5 font-mono">
                    python local.py --skip-etl
                  </code>{' '}
                  to serve <code className="font-mono">./local_data</code> with HTTP 206 Range + CORS.
                </p>
              </div>
            </div>
          </Card>
        </main>
        <FeedbackDrawer
          open={feedbackDrawerOpen}
          onClose={() => setFeedbackDrawerOpen(false)}
          githubSession={githubSession}
          onSessionChange={setGithubSession}
          onNotice={showNotice}
        />
      </div>
    );
  }

  const isExploreView =
    !(activeView === 'practice' && practiceSession) &&
    !(activeView === 'prebuilt' && manifest);

  return (
    <div
      className={
        isExploreView
          ? 'flex h-screen flex-col overflow-hidden bg-[var(--bg-primary)]'
          : 'min-h-screen bg-[var(--bg-primary)] flex flex-col'
      }
    >
      <Navbar
        manifest={manifest}
        activeView={activeView}
        activeSemanticShardCount={activeSemanticShards.length}
        quizCount={quizzes.length}
        activeQuizQuestionCount={activeQuiz?.questionIds.length ?? 0}
        backupStatus={backupStatus}
        githubSession={githubSession}
        githubAuthBusy={githubAuthBusy}
        githubUsername={githubSession?.username ?? null}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSelectView={(v) => setActiveView(v)}
        onOpenSemanticModal={() => openSemanticModal()}
        onOpenQuizManager={() => setQuizManagerOpen(true)}
        onOpenFeedback={() => setFeedbackDrawerOpen(true)}
        onGitHubLogin={() => {
          if (githubSession) {
            setQuizManagerOpen(true);
            return;
          }
          if (getGitHubConfig().isOAuthConfigured) {
            try {
              startGitHubOAuthFlow();
            } catch (err: unknown) {
              showNotice(
                err instanceof Error ? err.message : 'Unable to start GitHub OAuth flow.',
              );
              setFeedbackDrawerOpen(true);
            }
          } else {
            setFeedbackDrawerOpen(true);
          }
        }}
        onGitHubLogout={() => {
          void signOutGitHub();
          setGithubSession(null);
          showNotice('Signed out of GitHub.');
        }}
        onOpenMobileQuizBuilder={() => setMobileQuizBuilderOpen(true)}
        onNotice={showNotice}
      />

      {activeView === 'practice' && practiceSession ? (
        <StudentPracticeView
          title={practiceSession.title}
          subtitle={practiceSession.subtitle}
          questions={practiceSession.questions}
          onExit={() => {
            setPracticeSession(null);
            setActiveView('prebuilt');
          }}
        />
      ) : activeView === 'prebuilt' && manifest ? (
        <PreBuiltQuizzesView
          manifest={manifest}
          sharedPayload={sharedPrebuiltPayload}
          sharedSourceUrl={sharedSourceUrl}
          initialSelectedId={prebuiltCatalogId}
          onClonedToWorkspace={async (newQuizId) => {
            await refreshWorkspace(newQuizId);
            setQuizManagerOpen(true);
          }}
          onLaunchPractice={(title, qs, subtitle) => {
            setPracticeSession({ title, questions: qs, subtitle });
            setActiveView('practice');
          }}
          onNotice={showNotice}
        />
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 gap-6 px-4 py-6 sm:px-6">
          {/* Desktop Sidebar */}
          <div
            className={`hidden shrink-0 lg:relative lg:flex lg:h-full lg:flex-col lg:overflow-hidden transition-[width] duration-300 ease-in-out ${
              sidebarCollapsed ? 'lg:w-12' : 'lg:w-80'
            }`}
          >
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand filters sidebar"
              title={
                manifest
                  ? `Expand filters (${manifest.totalQuestions.toLocaleString()} questions)`
                  : 'Expand filters'
              }
              tabIndex={sidebarCollapsed ? 0 : -1}
              aria-hidden={!sidebarCollapsed}
              className={`absolute top-0 left-0 z-10 flex h-12 w-12 items-center justify-center gap-0.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-2xs transition-all duration-300 ease-in-out hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] cursor-pointer ${
                sidebarCollapsed
                  ? 'scale-100 opacity-100 pointer-events-auto'
                  : 'scale-95 opacity-0 pointer-events-none'
              }`}
            >
              <Database className="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <ChevronsRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>

            <div
              aria-hidden={sidebarCollapsed}
              className={`flex h-full w-80 flex-col gap-4 transition-all duration-300 ease-in-out ${
                sidebarCollapsed
                  ? '-translate-x-full opacity-0 pointer-events-none'
                  : 'translate-x-0 opacity-100'
              }`}
            >
              {manifest ? (
                <TopicsFilterSummaryCard
                  totalQuestions={manifest.totalQuestions}
                  loadedCount={loadedQuestionCount}
                  selectedCount={showTopicSelectionPrompt ? 0 : displayedSelectedCount}
                  loadTimeMs={avgLoadTimeMs}
                  onCollapse={() => setSidebarCollapsed(true)}
                />
              ) : (
                <Skeleton className="h-24 w-full shrink-0" />
              )}
              <OverflowBlurScrollArea
                className="min-h-0 flex-1"
                scrollClassName="lg:pr-1"
              >
                {manifest ? (
                  <FilterSidebar
                    manifest={manifest}
                    filters={filters}
                    sidebarMode={sidebarMode}
                    onChangeSidebarMode={setSidebarMode}
                    exploreFilters={filtersByMode.explore}
                    searchFilters={filtersByMode.search}
                    explorePanelData={{
                      ascpPathFacets: exploreQueryData.ascpPathFacets,
                      availableBloomLevels: exploreQueryData.availableBloomLevels,
                      bloomCounts: exploreQueryData.bloomCounts,
                      difficultyCount: exploreQueryData.showTopicSelectionPrompt
                        ? 0
                        : exploreQueryData.rawTotalCount,
                      markCounts: exploreQueryData.markCounts,
                      loadedCount: exploreQueryData.loadedQuestionCount,
                      facetsLoading: exploreQueryData.facetsLoading,
                    }}
                    searchPanelData={{
                      ascpPathFacets: searchQueryData.ascpPathFacets,
                      availableBloomLevels: searchQueryData.availableBloomLevels,
                      bloomCounts: searchQueryData.bloomCounts,
                      difficultyCount: searchQueryData.showTopicSelectionPrompt
                        ? 0
                        : hasSearchSemantic
                          ? Math.max(semanticRawTotal, semanticResults.length)
                          : searchQueryData.rawTotalCount,
                      markCounts: searchQueryData.markCounts,
                      loadedCount: searchQueryData.loadedQuestionCount,
                      facetsLoading: searchQueryData.facetsLoading,
                    }}
                    onUpdateExploreFilters={updateExploreFilters}
                    onUpdateSearchFilters={updateSearchFilters}
                    ascpPathFacets={ascpPathFacets}
                    availableBloomLevels={availableBloomLevels}
                    bloomCounts={bloomCounts}
                    difficultyCount={showTopicSelectionPrompt ? 0 : displayedSelectedCount}
                    markCounts={markCounts}
                    loadedCount={loadedQuestionCount}
                    facetsLoading={facetsLoading}
                    onEnsureTopicFacets={ensureTopicFacets}
                    activeSemanticShards={activeSemanticShards}
                    unloadedSemanticShards={unloadedSelectedShards}
                    semanticPrompt={semanticPrompt}
                    semanticLoading={semanticLoading}
                    semanticBankCounts={
                      hasSearchSemantic
                        ? semanticBankCounts
                        : searchQueryData.hasSearchKeyword
                          ? searchQueryData.keywordBankCounts
                          : null
                    }
                    semanticSearchHistory={semanticSearchHistory}
                    activeSemanticHistoryId={activeSemanticHistoryId}
                    searchVocabulary={searchVocabulary}
                    onUpdateFilters={updateFilters}
                    onResetFilters={resetFilters}
                    onOpenSemanticModal={() => openSemanticModal()}
                    onIncludeUnloadedSemanticShards={() =>
                      openSemanticModal(
                        Array.from(new Set([...activeSemanticShards, ...unloadedSelectedShards])),
                      )
                    }
                    onSubmitSemanticPrompt={handleSubmitSemanticPrompt}
                    onClearSemanticPrompt={handleClearSemanticPrompt}
                    onClearKeywordSearch={handleClearKeywordSearch}
                    onRestoreSemanticHistory={handleRestoreSemanticHistory}
                    onOpenSemanticLogModal={() => setSemanticLogModalOpen(true)}
                  />
                ) : (
                  <div className="space-y-4">
                    <Skeleton className="h-44 w-full" />
                    <Skeleton className="h-96 w-full" />
                  </div>
                )}
              </OverflowBlurScrollArea>
            </div>
          </div>

          {/* Mobile Filter Modal */}
          {mobileFiltersOpen && manifest && (
            <div
              className="fixed inset-0 z-40 flex items-center justify-center p-4 lg:hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Filters"
            >
              <div
                className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
                onClick={() => setMobileFiltersOpen(false)}
                aria-hidden="true"
              />
              <div className="relative z-10 flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-primary)] shadow-2xl">
                <div className="flex shrink-0 items-center justify-between px-4 pt-4 pb-3">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">Filters</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setMobileFiltersOpen(false)}
                    aria-label="Close Filters"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-4">
                  <div className="shrink-0 px-4">
                    <TopicsFilterSummaryCard
                      totalQuestions={manifest.totalQuestions}
                      loadedCount={loadedQuestionCount}
                      selectedCount={showTopicSelectionPrompt ? 0 : displayedSelectedCount}
                      loadTimeMs={avgLoadTimeMs}
                    />
                  </div>
                  <OverflowBlurScrollArea className="flex-1 min-h-0" contentClassName="px-4 pb-4">
                    <FilterSidebar
                      manifest={manifest}
                      filters={filters}
                      sidebarMode={sidebarMode}
                      onChangeSidebarMode={setSidebarMode}
                      exploreFilters={filtersByMode.explore}
                      searchFilters={filtersByMode.search}
                      explorePanelData={{
                        ascpPathFacets: exploreQueryData.ascpPathFacets,
                        availableBloomLevels: exploreQueryData.availableBloomLevels,
                        bloomCounts: exploreQueryData.bloomCounts,
                        difficultyCount: exploreQueryData.showTopicSelectionPrompt
                          ? 0
                          : exploreQueryData.rawTotalCount,
                        markCounts: exploreQueryData.markCounts,
                        loadedCount: exploreQueryData.loadedQuestionCount,
                        facetsLoading: exploreQueryData.facetsLoading,
                      }}
                      searchPanelData={{
                        ascpPathFacets: searchQueryData.ascpPathFacets,
                        availableBloomLevels: searchQueryData.availableBloomLevels,
                        bloomCounts: searchQueryData.bloomCounts,
                        difficultyCount: searchQueryData.showTopicSelectionPrompt
                          ? 0
                          : hasSearchSemantic
                            ? Math.max(semanticRawTotal, semanticResults.length)
                            : searchQueryData.rawTotalCount,
                        markCounts: searchQueryData.markCounts,
                        loadedCount: searchQueryData.loadedQuestionCount,
                        facetsLoading: searchQueryData.facetsLoading,
                      }}
                      onUpdateExploreFilters={updateExploreFilters}
                      onUpdateSearchFilters={updateSearchFilters}
                      ascpPathFacets={ascpPathFacets}
                      availableBloomLevels={availableBloomLevels}
                      bloomCounts={bloomCounts}
                      difficultyCount={showTopicSelectionPrompt ? 0 : displayedSelectedCount}
                      markCounts={markCounts}
                      loadedCount={loadedQuestionCount}
                      facetsLoading={facetsLoading}
                      onEnsureTopicFacets={ensureTopicFacets}
                      activeSemanticShards={activeSemanticShards}
                      unloadedSemanticShards={unloadedSelectedShards}
                      semanticPrompt={semanticPrompt}
                      semanticLoading={semanticLoading}
                      semanticBankCounts={
                        hasSearchSemantic
                          ? semanticBankCounts
                          : searchQueryData.hasSearchKeyword
                            ? searchQueryData.keywordBankCounts
                            : null
                      }
                      semanticSearchHistory={semanticSearchHistory}
                      activeSemanticHistoryId={activeSemanticHistoryId}
                      searchVocabulary={searchVocabulary}
                      onUpdateFilters={updateFilters}
                      onResetFilters={resetFilters}
                      onOpenSemanticModal={() => {
                        setMobileFiltersOpen(false);
                        openSemanticModal();
                      }}
                      onIncludeUnloadedSemanticShards={() => {
                        setMobileFiltersOpen(false);
                        openSemanticModal(
                          Array.from(new Set([...activeSemanticShards, ...unloadedSelectedShards])),
                        );
                      }}
                      onSubmitSemanticPrompt={handleSubmitSemanticPrompt}
                      onClearSemanticPrompt={handleClearSemanticPrompt}
                      onClearKeywordSearch={handleClearKeywordSearch}
                      onRestoreSemanticHistory={handleRestoreSemanticHistory}
                      onOpenSemanticLogModal={() => {
                        setMobileFiltersOpen(false);
                        setSemanticLogModalOpen(true);
                      }}
                    />
                  </OverflowBlurScrollArea>
                </div>
              </div>
            </div>
          )}

          {/* Main Content Area */}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
            {(queryError || semanticError) && (
              <Card className="shrink-0 border-rose-200 bg-rose-50/70 p-4 text-sm text-rose-900">
                <strong className="font-semibold">Query Error: </strong>
                {semanticError || queryError}
              </Card>
            )}

            {/* Question List */}
            {showTopicSelectionPrompt ? (
              <div className="flex min-h-0 flex-1 items-center justify-center p-4">
                <Card className="max-w-md p-8 text-center space-y-3">
                  <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[var(--bg-subtle,rgba(148,163,184,0.12))] text-[var(--text-secondary)]">
                    <ListFilter className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      Select one or more topics
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Choose a discipline or topic from the Topics filter to view matching questions.
                    </p>
                  </div>
                  <div className="pt-1 lg:hidden">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setMobileFiltersOpen(true)}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Select Topics
                    </Button>
                  </div>
                </Card>
              </div>
            ) : isSearchSearching || (isBusy && displayedItems.length === 0) ? (
              <OverflowBlurScrollArea
                className="min-h-0 flex-1"
                scrollClassName="px-1 pt-1"
                contentClassName="space-y-4 min-h-[200%]"
              >
                <SearchingPlaceholderList />
              </OverflowBlurScrollArea>
            ) : displayedItems.length === 0 ? (
              <Card className="shrink-0 p-10 text-center space-y-3">
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  No questions matched the active filter criteria.
                </p>
                <Button variant="outline" size="sm" onClick={resetFilters}>
                  Reset All Filters
                </Button>
              </Card>
            ) : (
              <OverflowBlurScrollArea
                scrollRef={questionListRef}
                aria-busy={isBusy}
                className={`min-h-0 flex-1 transition-opacity duration-200 ${
                  isBusy ? 'opacity-55 pointer-events-none' : 'opacity-100'
                }`}
                scrollClassName="px-1 pt-1"
                fadeClassName="h-16"
              >
                <div
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                    width: '100%',
                    position: 'relative',
                  }}
                >
                  {virtualItems.map((virtualRow) => {
                    const { question, semanticMatch } = displayedItems[virtualRow.index];
                    return (
                      <div
                        key={question.id}
                        data-index={virtualRow.index}
                        ref={(el) => {
                          rowVirtualizer.measureElement(el);
                          if (el) {
                            questionCardRefs.current.set(question.id, el);
                          } else {
                            questionCardRefs.current.delete(question.id);
                          }
                        }}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${virtualRow.start}px)`,
                        }}
                      >
                        <QuestionCard
                          question={question}
                          manifest={manifest}
                          globalReveal={globalReveal}
                          onToggleGlobalReveal={() => setGlobalReveal((prev) => !prev)}
                          semanticMatch={semanticMatch}
                          quizzes={quizzes}
                          activeQuizId={activeQuiz?.id ?? null}
                          mark={savedMarksById.get(question.id) ?? null}
                          getMark={(id) => savedMarksById.get(id) ?? null}
                          isFocused={
                            focusedQuestionId ? focusedQuestionId === question.id : undefined
                          }
                          onAddToQuiz={handleAddToQuiz}
                          onRemoveFromQuiz={handleRemoveFromQuiz}
                          onQuickCreateAndAdd={handleQuickCreateAndAdd}
                          onUpdateMark={handleUpdateMark}
                          onSuggestCorrection={setErrataQuestion}
                          localRemixes={remixesByParent[question.id] ?? []}
                          onOpenRemix={(sourceQuestion, parentQuestionId, editingRemix) =>
                            setRemixModalState({ sourceQuestion, parentQuestionId, editingRemix })
                          }
                          onDeleteRemix={async (remixId) => {
                            await deleteRemixedQuestion(remixId);
                            await refreshWorkspace();
                            showNotice('Removed local question remix.');
                          }}
                          onDeferredAction={showNotice}
                        />
                      </div>
                    );
                  })}
                </div>
              </OverflowBlurScrollArea>
            )}

            {/* Question Position Status */}
            {!showTopicSelectionPrompt &&
              (displayedTotal > 0 ||
                isSearchSearching ||
                (isSemanticActive && semanticLoadTimeMs !== null) ||
                (hasSearchKeyword && keywordLoadTimeMs !== null)) && (() => {
              const activeQuestionRanges = isSemanticActive
                ? semanticQuestionRanges
                : questionRanges;
              const focusedItemId =
                (focusedQuestionId &&
                displayedItems.some((item) => item.question.id === focusedQuestionId)
                  ? focusedQuestionId
                  : displayedItems[0]?.question.id) ?? null;
              const focusedQuestionRange = focusedItemId
                ? activeQuestionRanges[focusedItemId]
                : undefined;
              const displayedQuestionTotal = isSemanticActive
                ? Math.max(semanticRawTotal, semanticResults.length)
                : Math.max(rawTotalCount, totalCount);
              const questionPositionLabel =
                displayedQuestionTotal === 0
                  ? '—'
                  : focusedQuestionRange
                    ? focusedQuestionRange.end > focusedQuestionRange.start
                      ? `${focusedQuestionRange.start.toLocaleString()}–${focusedQuestionRange.end.toLocaleString()}`
                      : focusedQuestionRange.start.toLocaleString()
                    : '1';
              const questionTotalLabel =
                displayedQuestionTotal === 0
                  ? '—'
                  : displayedQuestionTotal.toLocaleString();

              const activeSearchLoadTimeMs = isSemanticActive
                ? semanticLoadTimeMs
                : hasSearchKeyword
                  ? keywordLoadTimeMs
                  : null;
              const completedSearchMs =
                isSemanticActive || hasSearchKeyword
                  ? (searchCompleteMs ?? activeSearchLoadTimeMs)
                  : null;
              const searchStatusLabel = isSearchSearching
                ? `Searching… ${(searchElapsedMs / 1000).toFixed(2)}s`
                : completedSearchMs !== null
                  ? `Search Complete in ${(completedSearchMs / 1000).toFixed(1)}s`
                  : null;

              return (
              <Card className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-fit flex-1 items-center justify-start">
                  {!isSemanticActive && (
                    <select
                      aria-label="Sort questions"
                      value={filters.sortBy}
                      onChange={(e) =>
                        updateFilters({ sortBy: e.target.value as SortOption, page: 1 })
                      }
                      className="h-8 shrink-0 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)]"
                    >
                      <option value="difficulty_asc">Sort: Difficulty (1 → 10)</option>
                      <option value="difficulty_desc">Sort: Difficulty (10 → 1)</option>
                      <option value="bloom_asc">Sort: Bloom (RE → AN)</option>
                      <option value="bloom_desc">Sort: Bloom (AN → RE)</option>
                      <option value="topic_asc">Sort: Topic (A → Z)</option>
                      <option value="topic_desc">Sort: Topic (Z → A)</option>
                    </select>
                  )}
                </div>
                <span className="shrink-0 text-center text-xs text-[var(--text-secondary)]">
                  Question{' '}
                  <strong className="text-[var(--text-primary)]">{questionPositionLabel}</strong> of{' '}
                  <strong className="text-[var(--text-primary)]">
                    {questionTotalLabel}
                  </strong>
                </span>
                <div className="flex min-w-fit flex-1 flex-wrap items-center justify-end gap-2">
                  {loadingMore && (
                    <span className="text-xs text-[var(--text-secondary)]">
                      Loading more…
                    </span>
                  )}
                  {searchStatusLabel && (
                    <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                      {searchStatusLabel}
                    </span>
                  )}
                </div>
              </Card>
              );
            })()}
          </main>

          {/* Desktop Right Aside: Quiz Builder */}
          <aside
            className={`hidden shrink-0 lg:relative lg:flex lg:h-full lg:flex-col lg:overflow-hidden transition-[width] duration-300 ease-in-out ${
              quizSidebarCollapsed ? 'lg:w-12' : 'lg:w-80'
            }`}
            aria-label="Quiz Builder"
          >
            <button
              type="button"
              onClick={() => setQuizSidebarCollapsed(false)}
              aria-label="Expand Quiz Builder sidebar"
              title="Expand Quiz Builder"
              tabIndex={quizSidebarCollapsed ? 0 : -1}
              aria-hidden={!quizSidebarCollapsed}
              className={`absolute top-0 right-0 z-10 flex h-12 w-12 items-center justify-center gap-0.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-2xs transition-all duration-300 ease-in-out hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] cursor-pointer ${
                quizSidebarCollapsed
                  ? 'scale-100 opacity-100 pointer-events-auto'
                  : 'scale-95 opacity-0 pointer-events-none'
              }`}
            >
              <ChevronsLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <ClipboardList className="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </button>

            <div
              aria-hidden={quizSidebarCollapsed}
              className={`flex h-full w-80 flex-col gap-4 transition-all duration-300 ease-in-out ${
                quizSidebarCollapsed
                  ? 'translate-x-full opacity-0 pointer-events-none'
                  : 'translate-x-0 opacity-100'
              }`}
            >
              <QuizBuilderSidebar
                manifest={manifest}
                activeView={activeView}
                quizCount={quizzes.length}
                activeQuizQuestionCount={activeQuiz?.questionIds.length ?? 0}
                backupStatus={backupStatus}
                onSelectPrebuilt={() => setActiveView('prebuilt')}
                onOpenMyQuizzes={() => setQuizManagerOpen(true)}
                onCreateNewQuiz={() => {
                  setQuizManagerOpen(true);
                  setFocusNewQuizCounter((c) => c + 1);
                }}
                onCollapse={() => setQuizSidebarCollapsed(true)}
              />
            </div>
          </aside>
        </div>
      )}

      {/* Mobile Quiz Builder Modal */}
      {mobileQuizBuilderOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Quiz Builder"
        >
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileQuizBuilderOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-primary)] shadow-2xl">
            <div className="flex shrink-0 items-center justify-between px-4 pt-4 pb-3">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                Quiz Builder
              </span>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMobileQuizBuilderOpen(false)}
                aria-label="Close Quiz Builder"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
              <QuizBuilderSidebar
                manifest={manifest}
                activeView={activeView}
                quizCount={quizzes.length}
                activeQuizQuestionCount={activeQuiz?.questionIds.length ?? 0}
                backupStatus={backupStatus}
                onSelectPrebuilt={() => {
                  setMobileQuizBuilderOpen(false);
                  setActiveView('prebuilt');
                }}
                onOpenMyQuizzes={() => {
                  setMobileQuizBuilderOpen(false);
                  setQuizManagerOpen(true);
                }}
                onCreateNewQuiz={() => {
                  setMobileQuizBuilderOpen(false);
                  setQuizManagerOpen(true);
                  setFocusNewQuizCounter((c) => c + 1);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {manifest && (
        <>
          <SemanticSearchModal
            open={semanticModalOpen}
            manifest={manifest}
            activeShardIds={modalPreselectShards ?? activeSemanticShards}
            initialPrompt={modalInitialPrompt}
            onClose={() => {
              setSemanticModalOpen(false);
              setModalPreselectShards(null);
            }}
            onActivate={(shardIds, promptHint) => {
              setActiveSemanticShards(shardIds);
              if (shardIds.length === 0) {
                setSemanticPrompt('');
                setUnfilteredSemanticResults([]);
                setUnfilteredSemanticRanges({});
              } else {
                const selectedSet = new Set(shardIds);
                const byDisc = new Map<string, typeof manifest.shards>();
                for (const s of manifest.shards) {
                  const arr = byDisc.get(s.disciplineCode) ?? [];
                  arr.push(s);
                  byDisc.set(s.disciplineCode, arr);
                }
                const nextDisciplines: string[] = [];
                const nextTopicCodes: string[] = [];
                for (const [discCode, shards] of byDisc.entries()) {
                  const matching = shards.filter((s) => selectedSet.has(s.shardId));
                  if (matching.length === shards.length && shards.length > 0) {
                    nextDisciplines.push(discCode);
                  } else {
                    for (const m of matching) {
                      nextTopicCodes.push(m.topicCode);
                    }
                  }
                }
                if (promptHint) {
                  setActiveView('explore');
                  handleSubmitSemanticPrompt(promptHint);
                } else {
                  updateFilters({
                    disciplines: nextDisciplines,
                    topicCodes: nextTopicCodes,
                    ascpPaths: [],
                    subtopics: [],
                    leafTopics: [],
                    page: 1,
                  });
                }
              }
            }}
          />
          <QuizManagerDrawer
            open={quizManagerOpen}
            focusNewQuizRequest={focusNewQuizCounter}
            manifest={manifest}
            quizzes={quizzes}
            activeQuizId={activeQuiz?.id ?? null}
            backupStatus={backupStatus}
            githubSession={githubSession}
            onGitHubSessionChange={setGithubSession}
            onOpenFeedbackDrawer={() => setFeedbackDrawerOpen(true)}
            onClose={() => setQuizManagerOpen(false)}
            onWorkspaceChanged={refreshWorkspace}
            onSelectActiveQuiz={handleSelectActiveQuiz}
            onLaunchPractice={(title, qs, subtitle) => {
              setPracticeSession({ title, questions: qs, subtitle });
              setActiveView('practice');
            }}
            onNotice={showNotice}
            linkedSemanticSearches={semanticSearchHistory}
            onRestoreSemanticSearch={handleRestoreSemanticHistory}
          />
          <SemanticSearchLogModal
            open={semanticLogModalOpen}
            onClose={() => setSemanticLogModalOpen(false)}
            entries={semanticSearchHistory}
            activeEntryId={isSemanticActive || hasSearchKeyword ? activeSemanticHistoryId : null}
            quizzes={quizzes}
            onRestoreEntry={handleRestoreSemanticHistory}
            onToggleLock={handleToggleSemanticLock}
            onDeleteEntry={handleDeleteSemanticHistory}
            onClearUnlocked={handleClearUnlockedSemanticHistory}
            onToggleQuizLink={handleToggleSemanticQuizLink}
            onUpdateNote={handleUpdateSemanticNote}
          />
        </>
      )}

      <FeedbackDrawer
        open={feedbackDrawerOpen}
        onClose={() => setFeedbackDrawerOpen(false)}
        githubSession={githubSession}
        onSessionChange={setGithubSession}
        onNotice={showNotice}
      />

      <QuestionErrataModal
        open={errataQuestion !== null}
        question={errataQuestion}
        githubSession={githubSession}
        onClose={() => setErrataQuestion(null)}
        onOpenFeedbackAuth={() => setFeedbackDrawerOpen(true)}
        onSubmitted={(issueUrl, issueNumber) =>
          showNotice(`Submitted Errata GitHub Issue #${issueNumber} (${issueUrl}).`)
        }
      />

      <QuestionRemixModal
        open={remixModalState !== null}
        sourceQuestion={remixModalState?.sourceQuestion ?? null}
        parentQuestionId={remixModalState?.parentQuestionId ?? null}
        editingRemix={remixModalState?.editingRemix ?? null}
        manifest={manifest}
        githubSession={githubSession}
        onClose={() => setRemixModalState(null)}
        onOpenFeedbackAuth={() => setFeedbackDrawerOpen(true)}
        onSavedLocal={() => {
          void refreshWorkspace();
          showNotice('Saved remixed variant locally.');
        }}
        onSubmittedCommunity={(_record, issueUrl, issueNumber) => {
          void refreshWorkspace();
          showNotice(`Saved locally & submitted Variant Issue #${issueNumber} (${issueUrl}).`);
        }}
      />

      <TruncatedTextTooltip />

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 right-4 z-50 flex max-w-md items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg backdrop-blur-sm ${
            notice.isError
              ? 'border-rose-300 bg-rose-50/95 text-rose-950 dark:border-rose-800 dark:bg-rose-950/95 dark:text-rose-100'
              : 'border-emerald-300 bg-emerald-50/95 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/95 dark:text-emerald-100'
          }`}
        >
          {notice.isError ? (
            <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
          )}
          <span className="flex-1 leading-snug">{notice.message}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
