import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronsLeft,
  Database,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import { AutocompleteSearchInput } from '@/components/AutocompleteSearchInput';
import { Badge, Button, Card, Checkbox as TreeCheckbox } from '@/components/ui/primitives';
import type { SemanticSearchHistoryRecord } from '@/lib/db';
import type { VocabularyIndex } from '@/lib/fuzzySearch';
import { EMPTY_BANK_SELECTION, EMPTY_BLOOM_SELECTION } from '@/lib/queryBuilder';
import { BLOOM_META, cn } from '@/lib/utils';
import {
  DEFAULT_FILTERS,
  type AscpPathFacet,
  type FilterState,
  type ManifestData,
  type MarkFilterTag,
  type ShardManifest,
} from '@/types/question';

export interface MarkCounts {
  good: number;
  bad: number;
  notes: number;
}

export interface SemanticBankCounts {
  byDiscipline: Map<string, number>;
  byTopicCode: Map<string, number>;
  byAscpPath: Map<string, number>;
}

export type SemanticSearchHistoryEntry = SemanticSearchHistoryRecord;

export type SidebarMode = 'explore' | 'search';

export interface SidebarPanelData {
  ascpPathFacets: AscpPathFacet[];
  availableBloomLevels?: string[] | null;
  bloomCounts?: Record<string, number> | null;
  difficultyCount?: number;
  markCounts?: MarkCounts;
  loadedCount?: number;
  facetsLoading: boolean;
}

export interface FilterSidebarProps {
  manifest: ManifestData;
  filters: FilterState;
  sidebarMode?: SidebarMode;
  onChangeSidebarMode?: (mode: SidebarMode) => void;
  exploreFilters?: FilterState;
  searchFilters?: FilterState;
  explorePanelData?: SidebarPanelData;
  searchPanelData?: SidebarPanelData;
  onUpdateExploreFilters?: (patch: Partial<FilterState>) => void;
  onUpdateSearchFilters?: (patch: Partial<FilterState>) => void;
  ascpPathFacets: AscpPathFacet[];
  availableBloomLevels?: string[] | null;
  bloomCounts?: Record<string, number> | null;
  difficultyCount?: number;
  markCounts?: MarkCounts;
  loadedCount?: number;
  facetsLoading: boolean;
  onEnsureTopicFacets: (topicCodes: string[]) => void;
  activeSemanticShards: string[];
  unloadedSemanticShards?: string[];
  semanticPrompt: string;
  semanticLoading: boolean;
  semanticBankCounts?: SemanticBankCounts | null;
  semanticSearchHistory?: SemanticSearchHistoryEntry[];
  activeSemanticHistoryId?: string | null;
  searchVocabulary?: VocabularyIndex | null;
  onUpdateFilters: (patch: Partial<FilterState>) => void;
  onResetFilters: () => void;
  onOpenSemanticModal: () => void;
  onIncludeUnloadedSemanticShards?: () => void;
  onSubmitSemanticPrompt: (prompt: string) => void;
  onClearSemanticPrompt: () => void;
  onClearKeywordSearch?: () => void;
  onRestoreSemanticHistory?: (entryId: string) => void;
  onOpenSemanticLogModal?: () => void;
}

interface PathTreeNode {
  label: string;
  fullPath: string;
  count: number;
  children: PathTreeNode[];
}

const MLS_DISCIPLINE_ORDER = ['BB', 'UA', 'BF', 'CH', 'HE', 'IM', 'MI', 'LO', 'MB'];

function getTreeToggleButtonClass(
  checked: boolean,
  partial = false,
  sizeClass = 'h-3.5 w-3.5',
): string {
  const isPartial = partial && !checked;
  return cn(
    'inline-flex shrink-0 items-center justify-center rounded border transition-colors cursor-pointer',
    sizeClass,
    checked
      ? 'border-[#e5d3ba] bg-[#EFE1CE] text-[#363945] hover:bg-[var(--cream-surface-hover)] dark:border-[var(--cream-border)] dark:bg-[#363945] dark:text-[#EFE1CE]'
      : isPartial
        ? 'border-slate-400 bg-transparent text-[#363945] hover:bg-[var(--cream-surface-soft)] dark:border-slate-500 dark:bg-transparent dark:text-[#EFE1CE]'
        : 'border-slate-300 bg-transparent text-[var(--text-secondary)] hover:bg-[var(--cream-surface-soft)] dark:border-slate-600 dark:bg-transparent',
  );
}

function buildPathTree(
  facets: AscpPathFacet[],
  shard: ShardManifest,
  isSingleShardDisc: boolean,
): PathTreeNode[] {
  const roots: PathTreeNode[] = [];

  for (const facet of facets) {
    const rawSegs = facet.ascpPath
      .split(' > ')
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawSegs.length === 0) continue;

    let startIdx = 0;
    if (rawSegs[0]?.toLowerCase() === shard.disciplineName.toLowerCase()) {
      startIdx = 1;
    }
    if (!isSingleShardDisc && rawSegs.length > startIdx + 1) {
      startIdx += 1;
    }

    const displaySegs = rawSegs.slice(startIdx);
    if (displaySegs.length === 0) continue;

    let currentLevel = roots;
    for (let i = 0; i < displaySegs.length; i++) {
      const label = displaySegs[i];
      const fullPath = rawSegs.slice(0, startIdx + i + 1).join(' > ');
      let node = currentLevel.find((n) => n.fullPath === fullPath);
      if (!node) {
        node = { label, fullPath, count: 0, children: [] };
        currentLevel.push(node);
      }
      node.count += facet.count;
      currentLevel = node.children;
    }
  }

  return roots;
}

function toggleArrayItem(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

type SidebarSectionId =
  | 'topics'
  | 'bloom'
  | 'difficulty'
  | 'questionType'
  | 'marks'
  | 'keyword'
  | 'semantic'
  | 'searchLog';

interface CollapsibleFilterCardProps {
  title: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  disabled?: boolean;
  headerAction?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Sidebar card whose body collapses down to its h2 header row.
 */
function CollapsibleFilterCard({
  title,
  collapsed,
  onToggle,
  disabled = false,
  headerAction,
  footer,
  children,
}: CollapsibleFilterCardProps): React.ReactElement {
  const isCollapsed = collapsed || disabled;

  return (
    <Card className={cn('p-4 transition-opacity duration-300 ease-in-out', disabled && 'opacity-60')}>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={disabled ? undefined : onToggle}
          aria-expanded={!isCollapsed}
          className={cn(
            'group flex min-w-0 flex-1 items-center gap-1.5 text-left',
            disabled ? 'cursor-not-allowed' : 'cursor-pointer',
          )}
        >
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)] transition-transform duration-300 ease-in-out',
              isCollapsed && '-rotate-90',
              !disabled && 'group-hover:text-[var(--text-primary)]',
            )}
          />
          <h2
            className={cn(
              'truncate text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]',
              !disabled && 'group-hover:text-[var(--text-primary)]',
            )}
          >
            {title}
          </h2>
        </button>
        {headerAction}
      </div>
      <div
        aria-hidden={isCollapsed}
        className={cn(
          'grid transition-all duration-300 ease-in-out',
          isCollapsed
            ? 'mt-0 grid-rows-[0fr] opacity-0 pointer-events-none invisible'
            : 'mt-3 grid-rows-[1fr] opacity-100 visible',
        )}
      >
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
      {footer}
    </Card>
  );
}

export interface TopicsFilterSummaryCardProps {
  totalQuestions: number;
  loadedCount: number;
  selectedCount: number;
  loadTimeMs: number;
  onCollapse?: () => void;
  className?: string;
}

/**
 * Sticky summary card rendered above the scrollable filter cards.
 */
export function TopicsFilterSummaryCard({
  totalQuestions,
  loadedCount,
  selectedCount,
  loadTimeMs,
  onCollapse,
  className,
}: TopicsFilterSummaryCardProps): React.ReactElement {
  const selectedPct =
    loadedCount > 0 ? Math.round((selectedCount / loadedCount) * 100) : 0;
  const [loadTimeVisible, setLoadTimeVisible] = useState(true);

  useEffect(() => {
    if (loadTimeMs > 0) {
      setLoadTimeVisible(true);
      return;
    }

    const timer = window.setTimeout(() => {
      setLoadTimeVisible(false);
    }, 3000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [loadTimeMs]);

  return (
    <Card
      onClick={onCollapse}
      role={onCollapse ? 'button' : undefined}
      tabIndex={onCollapse ? 0 : undefined}
      onKeyDown={
        onCollapse
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onCollapse();
              }
            }
          : undefined
      }
      aria-label={onCollapse ? 'Collapse filters sidebar' : undefined}
      title={onCollapse ? 'Collapse filters' : undefined}
      className={cn(
        'relative shrink-0 p-4 flex items-center justify-center',
        onCollapse
          ? 'group gap-2.5 cursor-pointer transition-colors hover:bg-[var(--bg-secondary)]'
          : 'gap-4',
        className,
      )}
    >
      {onCollapse && (
        <span
          aria-hidden="true"
          className="absolute left-2.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors group-hover:text-[var(--text-primary)]"
        >
          <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
        </span>
      )}
      <div
        className="shrink-0 flex items-center gap-2 text-[var(--text-secondary)]"
        title="Total questions in bank"
      >
        <Database className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
        <span className="text-xs font-medium tabular-nums">
          {totalQuestions.toLocaleString()}
        </span>
      </div>
      <div className="w-px self-stretch shrink-0 bg-[var(--border-color)]" aria-hidden="true" />
      <div className="shrink-0">
        <div
          className="grid grid-cols-[auto_auto_auto_auto] items-baseline gap-x-1.5 gap-y-1 text-xs text-[var(--text-secondary)] tabular-nums"
          title="Loaded questions with running median load time (last 2000 ms), and selected questions"
        >
          <span>Loaded</span>
          <span className="text-right">
            {loadedCount.toLocaleString()}
          </span>
          <span aria-hidden="true">|</span>
          <span
            className={cn(
              'whitespace-nowrap',
              loadTimeVisible
                ? 'opacity-100 transition-none'
                : 'opacity-0 transition-opacity duration-500',
            )}
          >
            {loadTimeMs} ms
          </span>

          <span>Selected</span>
          <span className="text-right font-semibold text-[var(--text-primary)]">
            {selectedCount.toLocaleString()}
          </span>
          <span aria-hidden="true">|</span>
          <span className="whitespace-nowrap font-semibold text-[var(--text-primary)]">
            {selectedPct}%
          </span>
        </div>
      </div>
    </Card>
  );
}

interface SidebarPanelUiState {
  expandedDiscs: Record<string, boolean>;
  expandedTopics: Record<string, boolean>;
  expandedPaths: Record<string, boolean>;
  collapsedSections: Record<SidebarSectionId, boolean>;
}

const DEFAULT_PANEL_UI_STATE: SidebarPanelUiState = {
  expandedDiscs: {},
  expandedTopics: {},
  expandedPaths: {},
  collapsedSections: {
    topics: false,
    bloom: false,
    difficulty: false,
    questionType: false,
    marks: false,
    keyword: false,
    semantic: false,
    searchLog: false,
  },
};

const SEARCH_AUTO_COLLAPSE_SECTIONS: SidebarSectionId[] = [
  'topics',
  'bloom',
  'difficulty',
  'questionType',
  'marks',
];

function buildSearchCollapsedSections(
  collapsed: boolean,
  hasActiveKeyword = false,
  hasActiveSemantic = false,
): Record<SidebarSectionId, boolean> {
  const keywordCollapsed = hasActiveSemantic && !hasActiveKeyword;
  return {
    ...DEFAULT_PANEL_UI_STATE.collapsedSections,
    keyword: keywordCollapsed,
    semantic: !keywordCollapsed,
    topics: collapsed,
    bloom: collapsed,
    difficulty: collapsed,
    questionType: collapsed,
    marks: collapsed,
  };
}

interface FilterSidebarPanelProps extends FilterSidebarProps {
  mode: SidebarMode;
  uiState: SidebarPanelUiState;
  onUpdateUiState: (updater: (prev: SidebarPanelUiState) => SidebarPanelUiState) => void;
}

function FilterSidebarPanel({
  mode,
  uiState,
  onUpdateUiState,
  manifest,
  filters,
  ascpPathFacets,
  availableBloomLevels,
  bloomCounts,
  difficultyCount = 0,
  markCounts,
  loadedCount = 0,
  facetsLoading,
  onEnsureTopicFacets,
  activeSemanticShards,
  unloadedSemanticShards = [],
  semanticPrompt,
  semanticLoading,
  semanticBankCounts = null,
  semanticSearchHistory = [],
  activeSemanticHistoryId = null,
  searchVocabulary = null,
  onUpdateFilters,
  onOpenSemanticModal,
  onIncludeUnloadedSemanticShards,
  onSubmitSemanticPrompt,
  onClearSemanticPrompt,
  onClearKeywordSearch,
  onRestoreSemanticHistory,
  onOpenSemanticLogModal,
}: FilterSidebarPanelProps): React.ReactElement {
  const [keywordDraft, setKeywordDraft] = useState(filters.keyword);
  const lastDispatchedKeywordRef = useRef(filters.keyword);
  const [semanticDraft, setSemanticDraft] = useState(semanticPrompt);
  const { expandedDiscs, expandedTopics, expandedPaths, collapsedSections } = uiState;
  const setExpandedDiscs = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>),
  ) => {
    onUpdateUiState((prev) => ({
      ...prev,
      expandedDiscs:
        typeof updater === 'function' ? updater(prev.expandedDiscs) : updater,
    }));
  };
  const setExpandedTopics = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>),
  ) => {
    onUpdateUiState((prev) => ({
      ...prev,
      expandedTopics:
        typeof updater === 'function' ? updater(prev.expandedTopics) : updater,
    }));
  };
  const setExpandedPaths = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>),
  ) => {
    onUpdateUiState((prev) => ({
      ...prev,
      expandedPaths:
        typeof updater === 'function' ? updater(prev.expandedPaths) : updater,
    }));
  };
  const [pendingExpandAllTopics, setPendingExpandAllTopics] = useState<Record<string, boolean>>({});
  const hasActiveSearch =
    filters.keyword.trim().length > 0 || semanticPrompt.trim().length > 0;
  const filtersDisabled = mode === 'search' && !hasActiveSearch;

  const toggleSection = (id: SidebarSectionId) => {
    if (filtersDisabled && SEARCH_AUTO_COLLAPSE_SECTIONS.includes(id)) return;
    onUpdateUiState((prev) => {
      if (id === 'keyword' || id === 'semantic') {
        const nextCollapsed = !prev.collapsedSections[id];
        const otherId: SidebarSectionId = id === 'keyword' ? 'semantic' : 'keyword';
        return {
          ...prev,
          collapsedSections: {
            ...prev.collapsedSections,
            [id]: nextCollapsed,
            [otherId]: !nextCollapsed,
          },
        };
      }
      return {
        ...prev,
        collapsedSections: {
          ...prev.collapsedSections,
          [id]: !prev.collapsedSections[id],
        },
      };
    });
  };

  useEffect(() => {
    setKeywordDraft(filters.keyword);
  }, [filters.keyword]);

  useEffect(() => {
    setSemanticDraft(semanticPrompt);
  }, [semanticPrompt]);

  useEffect(() => {
    if (filters.keyword !== lastDispatchedKeywordRef.current) {
      lastDispatchedKeywordRef.current = filters.keyword;
      setKeywordDraft(filters.keyword);
    }
  }, [filters.keyword]);

  const applyKeywordFilter = (keyword: string) => {
    lastDispatchedKeywordRef.current = keyword;
    if (keyword.trim().length === 0) {
      if (onClearKeywordSearch) {
        onClearKeywordSearch();
      } else {
        onUpdateFilters(DEFAULT_FILTERS);
      }
      return;
    }
    onUpdateFilters({
      keyword,
      disciplines: [],
      topicCodes: [],
      ascpPaths: [],
      subtopics: [],
      leafTopics: [],
      bloomLevels: [],
      page: 1,
    });
  };

  const disciplineGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        name: string;
        count: number;
        mlsWeight?: string;
        shards: ShardManifest[];
      }
    >();

    for (const shard of manifest.shards) {
      const existing = map.get(shard.disciplineCode);
      if (existing) {
        existing.count += shard.questionCount;
        existing.shards.push(shard);
      } else {
        const mls = manifest.disciplines[shard.disciplineCode]?.blueprintWeights?.MLS?.rawValue;
        map.set(shard.disciplineCode, {
          code: shard.disciplineCode,
          name: shard.disciplineName,
          count: shard.questionCount,
          mlsWeight: mls,
          shards: [shard],
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const idxA = MLS_DISCIPLINE_ORDER.indexOf(a.code);
      const idxB = MLS_DISCIPLINE_ORDER.indexOf(b.code);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.code.localeCompare(b.code);
    });
  }, [manifest]);

  const availableQuestionTypes = useMemo(() => {
    const set = new Set<string>();
    for (const s of manifest.shards) {
      for (const qt of Object.keys(s.questionTypeHistogram)) {
        set.add(qt);
      }
    }
    return Array.from(set).sort();
  }, [manifest]);

  const treeByTopicCode = useMemo(() => {
    const facetsByTopic = new Map<string, AscpPathFacet[]>();
    for (const f of ascpPathFacets) {
      const list = facetsByTopic.get(f.topicCode);
      if (list) {
        list.push(f);
      } else {
        facetsByTopic.set(f.topicCode, [f]);
      }
    }

    const result = new Map<string, PathTreeNode[]>();
    for (const disc of disciplineGroups) {
      const isSingleShardDisc = disc.shards.length === 1;
      for (const shard of disc.shards) {
        const facets = facetsByTopic.get(shard.topicCode) ?? [];
        if (facets.length > 0) {
          result.set(shard.topicCode, buildPathTree(facets, shard, isSingleShardDisc));
        }
      }
    }
    return result;
  }, [ascpPathFacets, disciplineGroups]);

  const activeSemanticBankCounts = mode === 'search' ? semanticBankCounts : null;
  const hasExplicitBankFilter =
    filters.disciplines.length > 0 ||
    filters.topicCodes.length > 0 ||
    filters.ascpPaths.length > 0;

  const isNodeFullySelectedForSearch = (
    node: PathTreeNode,
    parentChecked: boolean,
  ): boolean => {
    if (parentChecked || filters.ascpPaths.includes(node.fullPath)) return true;
    if (!activeSemanticBankCounts) {
      return isNodeFullySelected(node, parentChecked);
    }
    const matchingChildren = node.children.filter(
      (c) => (activeSemanticBankCounts.byAscpPath.get(c.fullPath) ?? 0) > 0,
    );
    return (
      matchingChildren.length > 0 &&
      matchingChildren.every((child) => isNodeFullySelectedForSearch(child, false))
    );
  };

  const finalizeBankSelection = (
    nextDisciplines: string[],
    nextTopicCodes: string[],
    nextAscpPaths: string[],
  ) => {
    const cleanDiscs = nextDisciplines.filter((d) => d !== EMPTY_BANK_SELECTION);
    const cleanTopics = nextTopicCodes.filter((t) => t !== EMPTY_BANK_SELECTION);
    const cleanPaths = nextAscpPaths.filter((p) => p !== EMPTY_BANK_SELECTION);
    if (
      activeSemanticBankCounts &&
      cleanDiscs.length === 0 &&
      cleanTopics.length === 0 &&
      cleanPaths.length === 0
    ) {
      onUpdateFilters({
        disciplines: [],
        topicCodes: [EMPTY_BANK_SELECTION],
        ascpPaths: [],
        subtopics: [],
        leafTopics: [],
        page: 1,
      });
      return;
    }
    onUpdateFilters({
      disciplines: cleanDiscs,
      topicCodes: cleanTopics,
      ascpPaths: cleanPaths,
      subtopics: [],
      leafTopics: [],
      page: 1,
    });
  };

  const handleToggleDiscipline = (
    disc: (typeof disciplineGroups)[number],
    isCurrentlyChecked: boolean,
  ) => {
    const discTopicCodes = new Set(disc.shards.map((s) => s.topicCode));
    const isDiscPath = (p: string) => p === disc.name || p.startsWith(`${disc.name} > `);

    if (activeSemanticBankCounts && !hasExplicitBankFilter) {
      const nextDisciplines = disciplineGroups
        .filter(
          (d) =>
            d.code !== disc.code &&
            (activeSemanticBankCounts.byDiscipline.get(d.code) ?? 0) > 0,
        )
        .map((d) => d.code);
      finalizeBankSelection(nextDisciplines, [], []);
      return;
    }

    if (isCurrentlyChecked) {
      finalizeBankSelection(
        filters.disciplines.filter((c) => c !== disc.code),
        filters.topicCodes.filter((t) => !discTopicCodes.has(t)),
        filters.ascpPaths.filter((p) => !isDiscPath(p)),
      );
    } else {
      onEnsureTopicFacets(disc.shards.map((s) => s.topicCode));
      finalizeBankSelection(
        Array.from(new Set([...filters.disciplines, disc.code])),
        filters.topicCodes.filter((t) => !discTopicCodes.has(t)),
        filters.ascpPaths.filter((p) => !isDiscPath(p)),
      );
    }
  };

  const handleToggleShard = (
    disc: (typeof disciplineGroups)[number],
    shard: ShardManifest,
    isCurrentlyChecked: boolean,
  ) => {
    const discChecked = filters.disciplines.includes(disc.code);
    const shardPrefix = `${shard.disciplineName} > ${shard.topicName}`;
    const isShardPath = (p: string) => p === shardPrefix || p.startsWith(`${shardPrefix} > `);

    if (activeSemanticBankCounts && !hasExplicitBankFilter) {
      const nextDisciplines = disciplineGroups
        .filter(
          (d) =>
            d.code !== disc.code &&
            (activeSemanticBankCounts.byDiscipline.get(d.code) ?? 0) > 0,
        )
        .map((d) => d.code);
      const nextTopicCodes = disc.shards
        .filter(
          (s) =>
            s.topicCode !== shard.topicCode &&
            (activeSemanticBankCounts.byTopicCode.get(s.topicCode) ?? 0) > 0,
        )
        .map((s) => s.topicCode);
      finalizeBankSelection(nextDisciplines, nextTopicCodes, []);
      return;
    }

    if (isCurrentlyChecked) {
      let nextDisciplines = filters.disciplines;
      let nextTopicCodes = filters.topicCodes;
      if (discChecked) {
        nextDisciplines = filters.disciplines.filter((c) => c !== disc.code);
        const siblingTopics = disc.shards
          .filter(
            (s) =>
              s.topicCode !== shard.topicCode &&
              (!activeSemanticBankCounts ||
                (activeSemanticBankCounts.byTopicCode.get(s.topicCode) ?? 0) > 0),
          )
          .map((s) => s.topicCode);
        nextTopicCodes = Array.from(new Set([...filters.topicCodes, ...siblingTopics]));
      } else {
        nextTopicCodes = filters.topicCodes.filter((t) => t !== shard.topicCode);
      }
      finalizeBankSelection(
        nextDisciplines,
        nextTopicCodes,
        filters.ascpPaths.filter((p) => !isShardPath(p)),
      );
    } else {
      onEnsureTopicFacets([shard.topicCode]);
      finalizeBankSelection(
        filters.disciplines,
        Array.from(new Set([...filters.topicCodes, shard.topicCode])),
        filters.ascpPaths.filter((p) => !isShardPath(p)),
      );
    }
  };

  const handleTogglePathNode = (
    targetNode: PathTreeNode,
    disc: (typeof disciplineGroups)[number],
    shard: ShardManifest,
    rootNodes: PathTreeNode[],
    isEffectivelyChecked: boolean,
  ) => {
    if (activeSemanticBankCounts && !hasExplicitBankFilter) {
      const nextDisciplines = disciplineGroups
        .filter(
          (d) =>
            d.code !== disc.code &&
            (activeSemanticBankCounts.byDiscipline.get(d.code) ?? 0) > 0,
        )
        .map((d) => d.code);
      const nextTopicCodes =
        disc.shards.length > 1
          ? disc.shards
              .filter(
                (s) =>
                  s.topicCode !== shard.topicCode &&
                  (activeSemanticBankCounts.byTopicCode.get(s.topicCode) ?? 0) > 0,
              )
              .map((s) => s.topicCode)
          : [];
      let nextAscpPaths = rootNodes
        .filter((n) => (activeSemanticBankCounts.byAscpPath.get(n.fullPath) ?? 0) > 0)
        .map((n) => n.fullPath);

      let currentNodes = rootNodes;
      while (currentNodes.length > 0) {
        const branch = currentNodes.find(
          (n) =>
            n.fullPath === targetNode.fullPath ||
            targetNode.fullPath.startsWith(`${n.fullPath} > `),
        );
        if (!branch) break;
        if (branch.fullPath === targetNode.fullPath) {
          nextAscpPaths = nextAscpPaths.filter(
            (p) =>
              p !== targetNode.fullPath && !p.startsWith(`${targetNode.fullPath} > `),
          );
          break;
        }
        if (nextAscpPaths.includes(branch.fullPath)) {
          nextAscpPaths = nextAscpPaths.filter((p) => p !== branch.fullPath);
          nextAscpPaths.push(
            ...branch.children
              .filter((c) => (activeSemanticBankCounts.byAscpPath.get(c.fullPath) ?? 0) > 0)
              .map((c) => c.fullPath),
          );
        }
        currentNodes = branch.children;
      }

      finalizeBankSelection(nextDisciplines, nextTopicCodes, Array.from(new Set(nextAscpPaths)));
      return;
    }

    if (!isEffectivelyChecked) {
      const nextPaths = filters.ascpPaths.filter(
        (p) => !p.startsWith(`${targetNode.fullPath} > `),
      );
      nextPaths.push(targetNode.fullPath);
      finalizeBankSelection(
        filters.disciplines,
        filters.topicCodes,
        Array.from(new Set(nextPaths)),
      );
      return;
    }

    const discChecked = filters.disciplines.includes(disc.code);
    const topicChecked = filters.topicCodes.includes(shard.topicCode);
    let nextDisciplines = [...filters.disciplines];
    let nextTopicCodes = [...filters.topicCodes];
    let nextAscpPaths = [...filters.ascpPaths];

    if (discChecked) {
      nextDisciplines = nextDisciplines.filter((c) => c !== disc.code);
      if (disc.shards.length > 1) {
        const siblingTopics = disc.shards
          .filter(
            (s) =>
              s.topicCode !== shard.topicCode &&
              (!activeSemanticBankCounts ||
                (activeSemanticBankCounts.byTopicCode.get(s.topicCode) ?? 0) > 0),
          )
          .map((s) => s.topicCode);
        nextTopicCodes = Array.from(new Set([...nextTopicCodes, ...siblingTopics]));
      }
      const matchingRoots = rootNodes
        .filter(
          (n) =>
            !activeSemanticBankCounts ||
            (activeSemanticBankCounts.byAscpPath.get(n.fullPath) ?? 0) > 0,
        )
        .map((n) => n.fullPath);
      nextAscpPaths = Array.from(new Set([...nextAscpPaths, ...matchingRoots]));
    } else if (topicChecked) {
      nextTopicCodes = nextTopicCodes.filter((t) => t !== shard.topicCode);
      const matchingRoots = rootNodes
        .filter(
          (n) =>
            !activeSemanticBankCounts ||
            (activeSemanticBankCounts.byAscpPath.get(n.fullPath) ?? 0) > 0,
        )
        .map((n) => n.fullPath);
      nextAscpPaths = Array.from(new Set([...nextAscpPaths, ...matchingRoots]));
    }

    let currentNodes = rootNodes;
    while (currentNodes.length > 0) {
      const branch = currentNodes.find(
        (n) =>
          n.fullPath === targetNode.fullPath ||
          targetNode.fullPath.startsWith(`${n.fullPath} > `),
      );
      if (!branch) break;
      if (branch.fullPath === targetNode.fullPath) {
        nextAscpPaths = nextAscpPaths.filter(
          (p) =>
            p !== targetNode.fullPath && !p.startsWith(`${targetNode.fullPath} > `),
        );
        break;
      }
      if (nextAscpPaths.includes(branch.fullPath)) {
        nextAscpPaths = nextAscpPaths.filter((p) => p !== branch.fullPath);
        nextAscpPaths.push(
          ...branch.children
            .filter(
              (c) =>
                !activeSemanticBankCounts ||
                (activeSemanticBankCounts.byAscpPath.get(c.fullPath) ?? 0) > 0,
            )
            .map((c) => c.fullPath),
        );
      }
      currentNodes = branch.children;
    }

    finalizeBankSelection(
      nextDisciplines,
      nextTopicCodes,
      Array.from(new Set(nextAscpPaths)),
    );
  };

  const isNodeFullySelected = (node: PathTreeNode, parentChecked: boolean): boolean => {
    if (parentChecked || filters.ascpPaths.includes(node.fullPath)) return true;
    return (
      node.children.length > 0 &&
      node.children.every((child) => isNodeFullySelected(child, false))
    );
  };

  const collectExpandablePaths = (nodes: PathTreeNode[]): string[] => {
    const paths: string[] = [];
    for (const node of nodes) {
      if (node.children.length > 0) {
        paths.push(node.fullPath, ...collectExpandablePaths(node.children));
      }
    }
    return paths;
  };

  useEffect(() => {
    const pendingCodes = Object.keys(pendingExpandAllTopics).filter(
      (code) => pendingExpandAllTopics[code],
    );
    if (pendingCodes.length === 0) return;
    const loadedCodes = pendingCodes.filter((code) => (treeByTopicCode.get(code)?.length ?? 0) > 0);
    if (loadedCodes.length === 0) return;

    setExpandedPaths((prev) => {
      const next = { ...prev };
      for (const code of loadedCodes) {
        for (const p of collectExpandablePaths(treeByTopicCode.get(code) ?? [])) {
          next[p] = true;
        }
      }
      return next;
    });
    setPendingExpandAllTopics((prev) => {
      const next = { ...prev };
      for (const code of loadedCodes) {
        delete next[code];
      }
      return next;
    });
  }, [treeByTopicCode, pendingExpandAllTopics]);

  const handleDoubleClickDiscipline = (
    disc: (typeof disciplineGroups)[number],
    currentlyExpanded: boolean,
  ) => {
    const nextExpanded = !currentlyExpanded;
    const codes = disc.shards.map((s) => s.topicCode);
    setExpandedDiscs((prev) => ({ ...prev, [disc.code]: nextExpanded }));
    setExpandedTopics((prev) => {
      const next = { ...prev };
      for (const c of codes) next[c] = nextExpanded;
      return next;
    });
    setExpandedPaths((prev) => {
      const next = { ...prev };
      for (const c of codes) {
        for (const p of collectExpandablePaths(treeByTopicCode.get(c) ?? [])) {
          next[p] = nextExpanded;
        }
      }
      return next;
    });
    if (nextExpanded) {
      const unloaded = codes.filter((c) => (treeByTopicCode.get(c)?.length ?? 0) === 0);
      if (unloaded.length > 0) {
        setPendingExpandAllTopics((prev) => {
          const next = { ...prev };
          for (const c of unloaded) next[c] = true;
          return next;
        });
      }
      onEnsureTopicFacets(codes);
    } else {
      setPendingExpandAllTopics((prev) => {
        const next = { ...prev };
        for (const c of codes) delete next[c];
        return next;
      });
    }
  };

  const handleDoubleClickShard = (shard: ShardManifest, currentlyExpanded: boolean) => {
    const nextExpanded = !currentlyExpanded;
    const nodes = treeByTopicCode.get(shard.topicCode) ?? [];
    setExpandedTopics((prev) => ({ ...prev, [shard.topicCode]: nextExpanded }));
    setExpandedPaths((prev) => {
      const next = { ...prev };
      for (const p of collectExpandablePaths(nodes)) {
        next[p] = nextExpanded;
      }
      return next;
    });
    if (nextExpanded) {
      if (nodes.length === 0) {
        setPendingExpandAllTopics((prev) => ({ ...prev, [shard.topicCode]: true }));
      }
      onEnsureTopicFacets([shard.topicCode]);
    } else {
      setPendingExpandAllTopics((prev) => {
        const next = { ...prev };
        delete next[shard.topicCode];
        return next;
      });
    }
  };

  const handleDoubleClickPathNode = (node: PathTreeNode, currentlyExpanded: boolean) => {
    const nextExpanded = !currentlyExpanded;
    setExpandedPaths((prev) => {
      const next = { ...prev, [node.fullPath]: nextExpanded };
      for (const p of collectExpandablePaths(node.children)) {
        next[p] = nextExpanded;
      }
      return next;
    });
  };

  const renderPathNodes = (
    nodes: PathTreeNode[],
    disc: (typeof disciplineGroups)[number],
    shard: ShardManifest,
    rootNodes: PathTreeNode[],
    parentChecked: boolean,
    depth = 0,
  ): React.ReactNode => {
    if (nodes.length === 0) return null;
    return (
      <div className={cn('space-y-1', depth > 0 && 'pl-4 border-l border-[var(--border-color)] ml-1.5')}>
        {nodes.map((node) => {
          const hasChildren = node.children.length > 0;
          const semNodeCount = activeSemanticBankCounts?.byAscpPath.get(node.fullPath) ?? 0;
          const filterNodeChecked = activeSemanticBankCounts
            ? (!hasExplicitBankFilter ? semNodeCount > 0 : isNodeFullySelectedForSearch(node, parentChecked))
            : isNodeFullySelected(node, parentChecked);
          const hasCheckedDescendant = filters.ascpPaths.some(
            (p) =>
              p.startsWith(`${node.fullPath} > `) &&
              (!activeSemanticBankCounts ||
                (activeSemanticBankCounts.byAscpPath.get(p) ?? 0) > 0),
          );
          const isChecked = activeSemanticBankCounts
            ? semNodeCount > 0 && filterNodeChecked
            : filterNodeChecked;
          const isPartial = activeSemanticBankCounts
            ? semNodeCount > 0 && !isChecked && hasCheckedDescendant
            : !isChecked && hasCheckedDescendant;
          const isExpanded = expandedPaths[node.fullPath] ?? false;
          const toggleNodeExpand = () =>
            setExpandedPaths((prev) => ({
              ...prev,
              [node.fullPath]: !isExpanded,
            }));

          return (
            <div key={node.fullPath} className="space-y-1">
              <div className="flex items-center justify-between gap-1.5 text-xs text-[var(--text-primary)]">
                {hasChildren ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <TreeCheckbox
                      checked={isChecked}
                      partial={isPartial}
                      onChange={() =>
                        handleTogglePathNode(node, disc, shard, rootNodes, filterNodeChecked)
                      }
                      ariaLabel={`Select ${node.label}`}
                    />
                    <button
                      type="button"
                      onClick={toggleNodeExpand}
                      onDoubleClick={() => handleDoubleClickPathNode(node, isExpanded)}
                      className={cn(
                        'min-w-0 flex-1 truncate text-left cursor-pointer',
                        depth === 0 ? 'font-medium text-[var(--text-primary)]' : 'text-[11px] text-[var(--text-secondary)]',
                      )}
                    >
                      {node.label}
                    </button>
                  </div>
                ) : (
                  <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                    <TreeCheckbox
                      checked={isChecked}
                      partial={isPartial}
                      onChange={() =>
                        handleTogglePathNode(node, disc, shard, rootNodes, filterNodeChecked)
                      }
                    />
                    <span className={cn('truncate', depth === 0 ? 'font-medium text-[var(--text-primary)]' : 'text-[11px] text-[var(--text-secondary)]')}>
                      {node.label}
                    </span>
                  </label>
                )}
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {(activeSemanticBankCounts ? semNodeCount : node.count).toLocaleString()}
                  </span>
                  {hasChildren ? (
                    <button
                      type="button"
                      aria-label={`Toggle ${node.label}`}
                      onClick={toggleNodeExpand}
                      onDoubleClick={() => handleDoubleClickPathNode(node, isExpanded)}
                      className={getTreeToggleButtonClass(isChecked, isPartial)}
                    >
                      {isExpanded ? (
                        <Minus className="h-3 w-3" />
                      ) : (
                        <Plus className="h-3 w-3" />
                      )}
                    </button>
                  ) : (
                    <span className="w-3.5 shrink-0" aria-hidden="true" />
                  )}
                </div>
              </div>
              {hasChildren &&
                isExpanded &&
                renderPathNodes(node.children, disc, shard, rootNodes, filterNodeChecked, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  };

  const clearKeywordSearch = () => {
    setKeywordDraft('');
    applyKeywordFilter(DEFAULT_FILTERS.keyword);
  };

  const keywordSearchCard = (
    <CollapsibleFilterCard
      title={
        <span className="inline-flex items-center gap-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          Keyword Search
        </span>
      }
      collapsed={collapsedSections.keyword}
      onToggle={() => toggleSection('keyword')}
    >
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = keywordDraft.trim();
          if (trimmed) {
            applyKeywordFilter(keywordDraft);
          }
        }}
      >
        <AutocompleteSearchInput
          id="keyword-search"
          ariaLabel="Keyword Search"
          value={keywordDraft}
          onChange={setKeywordDraft}
          vocabulary={searchVocabulary}
          placeholder="Search stem, objective, option, ID..."
          leftIcon={
            <Search className="pointer-events-none absolute left-2.5 top-2.5 z-10 h-4 w-4 text-slate-400" />
          }
          className="pl-8 bg-[var(--bg-primary)] border-[var(--border-color)] text-[var(--text-primary)] transition hover:bg-[var(--cream-surface-soft)]"
        />
        <div className="flex items-center gap-1.5">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!keywordDraft.trim()}
            className="flex-1 h-7 text-xs"
          >
            Search/Enter
          </Button>
          {(filters.keyword || keywordDraft) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={clearKeywordSearch}
              className="h-7 px-2 text-xs"
            >
              Clear
            </Button>
          )}
        </div>
      </form>
    </CollapsibleFilterCard>
  );

  const semanticSearchCard = (
    <CollapsibleFilterCard
      title={
        <span className="inline-flex items-center gap-1.5">
          <Sparkles
            className={cn(
              'h-3.5 w-3.5 shrink-0',
              activeSemanticShards.length > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-indigo-600 dark:text-indigo-400',
            )}
          />
          Semantic Search
        </span>
      }
      collapsed={collapsedSections.semantic}
      onToggle={() => toggleSection('semantic')}
      headerAction={
        activeSemanticShards.length > 0 ? (
          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 text-[10px] shrink-0">
            {activeSemanticShards.length} Pack{activeSemanticShards.length === 1 ? '' : 's'}
          </Badge>
        ) : (
          <Lock className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
        )
      }
    >
      <div
        className={cn(
          'rounded-lg border p-3',
          activeSemanticShards.length > 0
            ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-800/70 dark:bg-emerald-950/30'
            : 'border-indigo-200/80 bg-indigo-50/70 dark:border-indigo-800/70 dark:bg-indigo-950/30',
        )}
      >
        {activeSemanticShards.length === 0 ? (
          <>
            <p className="text-[11px] leading-relaxed text-indigo-900/80 dark:text-indigo-200/80">
              Requires explicit consent to download the AI embedding model (~33 MB) and
              chosen topic pack(s).
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenSemanticModal}
              className="mt-2 w-full border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70 dark:hover:bg-indigo-950/50"
            >
              Select Topic Packs &amp; Unlock
            </Button>
          </>
        ) : (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (semanticDraft.trim()) {
                onSubmitSemanticPrompt(semanticDraft.trim());
              }
            }}
          >
            {unloadedSemanticShards.length > 0 && (
              <div className="rounded border border-amber-200 bg-amber-50/80 px-2 py-1.5 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200 flex items-center justify-between gap-2">
                <span>
                  {unloadedSemanticShards.length} selected topic{unloadedSemanticShards.length === 1 ? '' : 's'} not downloaded yet.
                </span>
                {onIncludeUnloadedSemanticShards && (
                  <button
                    type="button"
                    onClick={onIncludeUnloadedSemanticShards}
                    className="shrink-0 font-semibold underline hover:no-underline cursor-pointer"
                  >
                    Download
                  </button>
                )}
              </div>
            )}
            <AutocompleteSearchInput
              ariaLabel="Semantic prompt query"
              value={semanticDraft}
              onChange={setSemanticDraft}
              vocabulary={searchVocabulary}
              placeholder="Ask a clinical concept or rule..."
              className="h-8 text-xs bg-[var(--bg-primary)] border-[var(--border-color)] text-[var(--text-primary)] transition hover:bg-[var(--cream-surface-soft)]"
            />
            <div className="flex items-center gap-1.5">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={!semanticDraft.trim() || semanticLoading}
                className="flex-1 h-7 text-xs"
              >
                {semanticLoading ? 'Searching...' : 'Search/Enter'}
              </Button>
              {semanticPrompt && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSemanticDraft('');
                    onClearSemanticPrompt();
                  }}
                  className="h-7 px-2 text-xs"
                >
                  Clear
                </Button>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenSemanticModal}
              className="w-full h-7 text-[11px] text-emerald-800 hover:bg-emerald-100/60"
            >
              Manage / Add Topic Packs
            </Button>
          </form>
        )}
      </div>
    </CollapsibleFilterCard>
  );

  return (
    <div className="flex flex-col gap-4">
      {mode === 'search' && (
        <>
          {keywordSearchCard}
          {semanticSearchCard}
        </>
      )}
      <CollapsibleFilterCard
        title="Question Bank"
        collapsed={collapsedSections.topics}
        onToggle={() => toggleSection('topics')}
        disabled={filtersDisabled}
      >
        <div className="space-y-2">
          {disciplineGroups.map((disc) => {
            const isSingleShardDisc = disc.shards.length === 1;
            const discChecked = filters.disciplines.includes(disc.code);
            const hasSelectedTopics = disc.shards.some(
              (s) =>
                filters.topicCodes.includes(s.topicCode) &&
                (!activeSemanticBankCounts ||
                  (activeSemanticBankCounts.byTopicCode.get(s.topicCode) ?? 0) > 0),
            );
            const hasSelectedPaths = filters.ascpPaths.some(
              (p) =>
                (p === disc.name || p.startsWith(`${disc.name} > `)) &&
                (!activeSemanticBankCounts ||
                  (activeSemanticBankCounts.byAscpPath.get(p) ?? 0) > 0),
            );
            const allShardsSelected =
              disc.shards.length > 0 &&
              disc.shards.every((s) => {
                if (
                  activeSemanticBankCounts &&
                  (activeSemanticBankCounts.byTopicCode.get(s.topicCode) ?? 0) === 0
                ) {
                  return true;
                }
                if (filters.topicCodes.includes(s.topicCode)) return true;
                const sNodes = treeByTopicCode.get(s.topicCode) ?? [];
                return (
                  sNodes.length > 0 &&
                  sNodes.every((n) => isNodeFullySelectedForSearch(n, false))
                );
              });
            const semDiscCount = activeSemanticBankCounts?.byDiscipline.get(disc.code) ?? 0;
            const filterDiscChecked = activeSemanticBankCounts
              ? !hasExplicitBankFilter
                ? semDiscCount > 0
                : semDiscCount > 0 && (discChecked || allShardsSelected)
              : discChecked || allShardsSelected;
            const isDiscChecked = filterDiscChecked;
            const isDiscPartial = activeSemanticBankCounts
              ? semDiscCount > 0 && !isDiscChecked && (hasSelectedTopics || hasSelectedPaths)
              : !isDiscChecked && (hasSelectedTopics || hasSelectedPaths);
            const isExpanded = expandedDiscs[disc.code] ?? false;
            const toggleDiscExpand = () => {
              const nextExpanded = !isExpanded;
              setExpandedDiscs((prev) => ({
                ...prev,
                [disc.code]: nextExpanded,
              }));
              if (nextExpanded && isSingleShardDisc) {
                onEnsureTopicFacets([disc.shards[0].topicCode]);
              }
            };

            return (
              <div key={disc.code} className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)]">
                <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <TreeCheckbox
                      checked={isDiscChecked}
                      partial={isDiscPartial}
                      sizeClass="h-4 w-4"
                      onChange={() => handleToggleDiscipline(disc, filterDiscChecked)}
                      ariaLabel={`Select ${disc.name.replace(/^Clinical\s+/, '')}`}
                    />
                    <button
                      type="button"
                      onClick={toggleDiscExpand}
                      onDoubleClick={() => handleDoubleClickDiscipline(disc, isExpanded)}
                      className="min-w-0 flex-1 truncate text-left text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                    >
                      {disc.name.replace(/^Clinical\s+/, '')}
                    </button>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Badge
                      className={cn(
                        'text-[10px] px-1.5 py-0 tabular-nums transition-colors',
                        isDiscChecked &&
                          'border-[#e5d3ba] bg-[#EFE1CE] text-[#363945] dark:border-[var(--cream-border)] dark:bg-[#363945] dark:text-[#EFE1CE]',
                        !isDiscChecked &&
                          isDiscPartial &&
                          'border-[#e5d3ba] bg-transparent text-[var(--text-primary)] dark:border-[var(--cream-border)] dark:bg-transparent',
                      )}
                    >
                      {(activeSemanticBankCounts ? semDiscCount : disc.count).toLocaleString()}
                    </Badge>
                    <button
                      type="button"
                      aria-label={`Toggle ${disc.name} subtopics`}
                      onClick={toggleDiscExpand}
                      onDoubleClick={() => handleDoubleClickDiscipline(disc, isExpanded)}
                      className={getTreeToggleButtonClass(isDiscChecked, isDiscPartial, 'h-4 w-4')}
                    >
                      {isExpanded ? (
                        <Minus className="h-3 w-3" />
                      ) : (
                        <Plus className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 space-y-1.5 rounded-b-lg">
                    {isSingleShardDisc ? (
                      (() => {
                        const soleShard = disc.shards[0];
                        const nodes = treeByTopicCode.get(soleShard.topicCode) ?? [];
                        if (nodes.length === 0) {
                          return (
                            <p className="text-[11px] text-[var(--text-secondary)] py-0.5">
                              {facetsLoading ? 'Loading subtopics...' : 'No subtopics loaded.'}
                            </p>
                          );
                        }
                        return renderPathNodes(nodes, disc, soleShard, nodes, discChecked);
                      })()
                    ) : (
                      disc.shards.map((shard) => {
                        const directTopicChecked =
                          discChecked || filters.topicCodes.includes(shard.topicCode);
                        const hasPathInTopic = filters.ascpPaths.some(
                          (p) =>
                            p.startsWith(`${shard.disciplineName} > ${shard.topicName}`) &&
                            (!activeSemanticBankCounts ||
                              (activeSemanticBankCounts.byAscpPath.get(p) ?? 0) > 0),
                        );
                        const topicNodes = treeByTopicCode.get(shard.topicCode) ?? [];
                        const allTopicNodesSelected =
                          topicNodes.length > 0 &&
                          topicNodes.every((n) =>
                            isNodeFullySelectedForSearch(n, directTopicChecked),
                          );
                        const semTopicCount =
                          activeSemanticBankCounts?.byTopicCode.get(shard.topicCode) ?? 0;
                        const filterTopicChecked = activeSemanticBankCounts
                          ? !hasExplicitBankFilter
                            ? semTopicCount > 0
                            : semTopicCount > 0 && (directTopicChecked || allTopicNodesSelected)
                          : directTopicChecked || allTopicNodesSelected;
                        const topicChecked = filterTopicChecked;
                        const isTopicPartial = activeSemanticBankCounts
                          ? semTopicCount > 0 && !topicChecked && hasPathInTopic
                          : !topicChecked && hasPathInTopic;
                        const topicExpanded = expandedTopics[shard.topicCode] ?? false;
                        const toggleTopicExpand = () => {
                          const nextExpanded = !topicExpanded;
                          setExpandedTopics((prev) => ({
                            ...prev,
                            [shard.topicCode]: nextExpanded,
                          }));
                          if (nextExpanded) {
                            onEnsureTopicFacets([shard.topicCode]);
                          }
                        };

                        return (
                          <div key={shard.shardId} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-primary)]">
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <TreeCheckbox
                                  checked={topicChecked}
                                  partial={isTopicPartial}
                                  onChange={() => handleToggleShard(disc, shard, filterTopicChecked)}
                                  ariaLabel={`Select ${shard.topicName}`}
                                />
                                <button
                                  type="button"
                                  onClick={toggleTopicExpand}
                                  onDoubleClick={() => handleDoubleClickShard(shard, topicExpanded)}
                                  className="min-w-0 flex-1 truncate text-left cursor-pointer"
                                >
                                  {shard.topicName}
                                </button>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                                  {(activeSemanticBankCounts ? semTopicCount : shard.questionCount).toLocaleString()}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Toggle ${shard.topicName} subtopics`}
                                  onClick={toggleTopicExpand}
                                  onDoubleClick={() => handleDoubleClickShard(shard, topicExpanded)}
                                  className={getTreeToggleButtonClass(topicChecked, isTopicPartial)}
                                >
                                  {topicExpanded ? (
                                    <Minus className="h-3 w-3" />
                                  ) : (
                                    <Plus className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            </div>
                            {topicExpanded && (
                              <div className="pl-4 border-l border-[var(--border-color)] ml-1.5 py-0.5">
                                {topicNodes.length === 0 ? (
                                  <p className="text-[11px] text-[var(--text-secondary)]">
                                    {facetsLoading ? 'Loading subtopics...' : 'No subtopics loaded.'}
                                  </p>
                                ) : (
                                  renderPathNodes(topicNodes, disc, shard, topicNodes, filterTopicChecked)
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </CollapsibleFilterCard>

      <CollapsibleFilterCard
        title="Bloom's Taxonomy Level"
        collapsed={collapsedSections.bloom}
        onToggle={() => toggleSection('bloom')}
        disabled={filtersDisabled}
        headerAction={
          <Button
            variant="ghost"
            size="sm"
            disabled={filtersDisabled}
            onClick={() =>
              onUpdateFilters({
                bloomLevels:
                  availableBloomLevels != null
                    ? [...availableBloomLevels]
                    : DEFAULT_FILTERS.bloomLevels,
                page: 1,
              })
            }
            className="h-6 px-2 text-xs shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-1.5">
          {(() => {
            const useShortBloomLabels =
              bloomCounts != null &&
              Object.values(bloomCounts).some((count) => count > 0);
            return (['RE', 'UN', 'AP', 'AN'] as const).map((code) => {
              const meta = BLOOM_META[code];
              const isAvailable =
                availableBloomLevels == null || availableBloomLevels.includes(code);
              const active = filters.bloomLevels.includes(code) && isAvailable;
              const count = bloomCounts?.[code] ?? 0;
              return (
                <label
                  key={code}
                  title={meta.label}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition',
                    isAvailable
                      ? 'hover:bg-[var(--cream-surface-soft)] cursor-pointer'
                      : 'opacity-50 cursor-not-allowed',
                  )}
                >
                  <TreeCheckbox
                    checked={active}
                    disabled={!isAvailable}
                    onChange={() => {
                      if (!isAvailable) return;
                      const currentClean = filters.bloomLevels.filter(
                        (c) => c !== EMPTY_BLOOM_SELECTION,
                      );
                      const toggled = toggleArrayItem(currentClean, code);
                      const nextBloom =
                        toggled.length === 0 &&
                        availableBloomLevels != null &&
                        availableBloomLevels.length > 0
                          ? [EMPTY_BLOOM_SELECTION]
                          : toggled;
                      onUpdateFilters({
                        bloomLevels: nextBloom,
                        page: 1,
                      });
                    }}
                  />
                  <span
                    className={cn(
                      'min-w-0 flex-1',
                      useShortBloomLabels ? 'truncate' : 'text-center',
                    )}
                  >
                    {useShortBloomLabels ? code : meta.label}
                  </span>
                  {count > 0 && (
                    <Badge
                      variant="outline"
                      className={cn(
                        'rounded-full text-[10px] px-1.5 py-0 tabular-nums shrink-0 transition-colors',
                        active &&
                          'border-[#e5d3ba] bg-[#EFE1CE] text-[#363945] dark:border-[var(--cream-border)] dark:bg-[#363945] dark:text-[#EFE1CE]',
                      )}
                    >
                      {count.toLocaleString()}
                    </Badge>
                  )}
                </label>
              );
            });
          })()}
        </div>
      </CollapsibleFilterCard>

      <CollapsibleFilterCard
        title="Difficulty"
        collapsed={collapsedSections.difficulty}
        onToggle={() => toggleSection('difficulty')}
        disabled={filtersDisabled}
        headerAction={
          <Button
            variant="ghost"
            size="sm"
            disabled={filtersDisabled}
            onClick={() =>
              onUpdateFilters({
                difficultyMin: DEFAULT_FILTERS.difficultyMin,
                difficultyMax: DEFAULT_FILTERS.difficultyMax,
                page: 1,
              })
            }
            className="h-6 px-2 text-xs shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </Button>
        }
      >
        <div className="flex items-center gap-2">
          {(() => {
            const hasLoadedQuestions = loadedCount > 0;
            const selectClassName = cn(
              'h-8 w-full appearance-none rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)] pl-2.5 pr-8 text-xs font-medium text-[var(--text-primary)] transition cursor-pointer',
              hasLoadedQuestions
                ? 'hover:bg-[var(--cream-surface-soft)]'
                : 'hover:bg-[var(--bg-surface)]',
            );
            const chevronClassName = cn(
              'pointer-events-none absolute inset-y-[1px] right-[1px] flex w-6 items-center justify-center rounded-r-[7px] border-l border-[var(--border-color)] transition-colors',
              hasLoadedQuestions
                ? 'bg-[#EFE1CE] text-[#363945] dark:bg-[#363945] dark:text-[#EFE1CE]'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]',
            );
            return (
              <>
                <div className="relative flex-1">
                  <select
                    aria-label="Minimum difficulty"
                    value={filters.difficultyMin}
                    onChange={(e) => {
                      const nextMin = Number(e.target.value);
                      onUpdateFilters({
                        difficultyMin: nextMin,
                        difficultyMax: Math.max(nextMin, filters.difficultyMax),
                        page: 1,
                      });
                    }}
                    className={selectClassName}
                  >
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        Min {n}
                      </option>
                    ))}
                  </select>
                  <span aria-hidden="true" className={chevronClassName}>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </span>
                </div>
                <span className="text-xs text-[var(--text-secondary)]">to</span>
                <div className="relative flex-1">
                  <select
                    aria-label="Maximum difficulty"
                    value={filters.difficultyMax}
                    onChange={(e) => {
                      const nextMax = Number(e.target.value);
                      onUpdateFilters({
                        difficultyMax: nextMax,
                        difficultyMin: Math.min(filters.difficultyMin, nextMax),
                        page: 1,
                      });
                    }}
                    className={selectClassName}
                  >
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        Max {n}
                      </option>
                    ))}
                  </select>
                  <span aria-hidden="true" className={chevronClassName}>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </span>
                </div>
                {difficultyCount > 0 && (
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-full text-[10px] px-1.5 py-0 tabular-nums shrink-0 transition-colors',
                      hasLoadedQuestions &&
                        'border-[#e5d3ba] bg-[#EFE1CE] text-[#363945] dark:border-[var(--cream-border)] dark:bg-[#363945] dark:text-[#EFE1CE]',
                    )}
                  >
                    {difficultyCount.toLocaleString()}
                  </Badge>
                )}
              </>
            );
          })()}
        </div>
      </CollapsibleFilterCard>

      {availableQuestionTypes.length > 1 && (
        <CollapsibleFilterCard
          title="Question Type"
          collapsed={collapsedSections.questionType}
          onToggle={() => toggleSection('questionType')}
          disabled={filtersDisabled}
        >
          <div className="flex flex-wrap gap-1.5">
            {availableQuestionTypes.map((qt) => {
              const active = filters.questionTypes.includes(qt);
              return (
                <button
                  key={qt}
                  type="button"
                  onClick={() =>
                    onUpdateFilters({
                      questionTypes: toggleArrayItem(filters.questionTypes, qt),
                      page: 1,
                    })
                  }
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer',
                    active
                      ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--cream-surface-soft)]',
                  )}
                >
                  {qt}
                </button>
              );
            })}
          </div>
        </CollapsibleFilterCard>
      )}

      <CollapsibleFilterCard
        title="Marks"
        collapsed={collapsedSections.marks}
        onToggle={() => toggleSection('marks')}
        disabled={filtersDisabled}
        headerAction={
          <Button
            variant="ghost"
            size="sm"
            disabled={filtersDisabled}
            onClick={() =>
              onUpdateFilters({
                marks: DEFAULT_FILTERS.marks,
                page: 1,
              })
            }
            className="h-6 px-2 text-xs shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'good', label: 'Good', count: markCounts?.good },
              { id: 'bad', label: 'Bad', count: markCounts?.bad },
              { id: 'notes', label: 'Notes', count: markCounts?.notes },
              { id: 'unmarked', label: 'Unmarked' },
            ] as Array<{ id: MarkFilterTag; label: string; count?: number }>
          ).map((chip) => {
            const active = filters.marks.includes(chip.id);
            return (
              <label
                key={chip.id}
                className="flex items-center gap-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--cream-surface-soft)] cursor-pointer"
              >
                <TreeCheckbox
                  checked={active}
                  onChange={() => {
                    const nextMarks = filters.marks.includes(chip.id)
                      ? filters.marks.filter((m) => m !== chip.id)
                      : [...filters.marks, chip.id];
                    onUpdateFilters({ marks: nextMarks, page: 1 });
                  }}
                />
                <span className="min-w-0 flex-1 truncate">
                  {chip.label}
                </span>
                {chip.count !== undefined && chip.count > 0 && (
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-full text-[10px] px-1.5 py-0 tabular-nums shrink-0 transition-colors',
                      active &&
                        'border-[#e5d3ba] bg-[#EFE1CE] text-[#363945] dark:border-[var(--cream-border)] dark:bg-[#363945] dark:text-[#EFE1CE]',
                    )}
                  >
                    {chip.count.toLocaleString()}
                  </Badge>
                )}
              </label>
            );
          })}
        </div>
      </CollapsibleFilterCard>

      {mode === 'search' && semanticSearchHistory.length > 0 && (
        <CollapsibleFilterCard
          title="Search Log"
          collapsed={collapsedSections.searchLog}
          onToggle={() => toggleSection('searchLog')}
        >
          <div className="space-y-1">
            {semanticSearchHistory.slice(0, 10).map((entry) => {
              const isKeywordEntry = entry.kind === 'keyword';
              const isActiveEntry =
                activeSemanticHistoryId === entry.id &&
                (isKeywordEntry
                  ? filters.keyword.trim().length > 0
                  : semanticPrompt.trim().length > 0);
              return (
                <button
                  key={entry.id}
                  type="button"
                  title={entry.note ? `${entry.prompt} — ${entry.note}` : entry.prompt}
                  onClick={() => onRestoreSemanticHistory?.(entry.id)}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-left transition-colors cursor-pointer',
                    isActiveEntry
                      ? 'border-[var(--cream-border)] bg-[var(--cream-surface)] text-[var(--cream-text)]'
                      : 'border-transparent text-[var(--text-primary)] hover:bg-[var(--cream-surface-soft)]',
                  )}
                >
                  <span className="min-w-0 flex-1 flex items-center gap-1">
                    {entry.locked && (
                      <Lock className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                    )}
                    {isKeywordEntry ? (
                      <Search className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                    ) : (
                      <Sparkles className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {entry.prompt}
                    </span>
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'shrink-0 text-[10px] px-1.5 py-0 tabular-nums',
                      isActiveEntry &&
                        'border-[#e5d3ba] bg-[#EFE1CE] text-[#363945] dark:border-[var(--cream-border)] dark:bg-[#363945] dark:text-[#EFE1CE]',
                    )}
                  >
                    {entry.resultCount.toLocaleString()}
                  </Badge>
                </button>
              );
            })}
            {semanticSearchHistory.length > 10 && onOpenSemanticLogModal && (
              <button
                type="button"
                onClick={onOpenSemanticLogModal}
                className="w-full flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--cream-surface-soft)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <span>View More</span>
                <Badge
                  variant="outline"
                  className="shrink-0 text-[10px] px-1.5 py-0 tabular-nums"
                >
                  {semanticSearchHistory.length.toLocaleString()}
                </Badge>
              </button>
            )}
          </div>
        </CollapsibleFilterCard>
      )}
    </div>
  );
}

/**
 * Sidebar with a non-collapsible Explore/Search mode switcher and a horizontal
 * carousel transitioning between independent Explore and Search filter panels.
 */
export function FilterSidebar(props: FilterSidebarProps): React.ReactElement {
  const {
    filters,
    sidebarMode,
    onChangeSidebarMode,
    exploreFilters,
    searchFilters,
    onUpdateFilters,
    onUpdateExploreFilters,
    onUpdateSearchFilters,
  } = props;

  const resolvedExploreFilters = exploreFilters ?? filters;
  const resolvedSearchFilters = searchFilters ?? filters;
  const resolvedUpdateExploreFilters = onUpdateExploreFilters ?? onUpdateFilters;
  const resolvedUpdateSearchFilters = onUpdateSearchFilters ?? onUpdateFilters;
  const hasActiveKeyword = resolvedSearchFilters.keyword.trim().length > 0;
  const hasActiveSemantic = props.semanticPrompt.trim().length > 0;
  const hasActiveSearch = hasActiveKeyword || hasActiveSemantic;
  const prevSearchActiveRef = useRef(hasActiveSearch);
  const prevKeywordActiveRef = useRef(hasActiveKeyword);
  const prevSemanticActiveRef = useRef(hasActiveSemantic);

  const [internalMode, setInternalMode] = useState<SidebarMode>('explore');
  const activeMode = sidebarMode ?? internalMode;
  const [transitionState, setTransitionState] = useState<{
    from: SidebarMode;
    to: SidebarMode;
    slid: boolean;
  } | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const [uiStateByMode, setUiStateByMode] = useState<{
    explore: SidebarPanelUiState;
    search: SidebarPanelUiState;
  }>(() => ({
    explore: DEFAULT_PANEL_UI_STATE,
    search: {
      ...DEFAULT_PANEL_UI_STATE,
      collapsedSections: buildSearchCollapsedSections(
        !hasActiveSearch,
        hasActiveKeyword,
        hasActiveSemantic,
      ),
    },
  }));

  useEffect(() => {
    if (prevSearchActiveRef.current === hasActiveSearch) return;
    prevSearchActiveRef.current = hasActiveSearch;
    const nextCollapsed = !hasActiveSearch;
    setUiStateByMode((prev) => {
      const nextSections = { ...prev.search.collapsedSections };
      for (const id of SEARCH_AUTO_COLLAPSE_SECTIONS) {
        nextSections[id] = nextCollapsed;
      }
      if (!hasActiveSearch) {
        nextSections.searchLog = false;
      }
      return {
        ...prev,
        search: {
          ...prev.search,
          collapsedSections: nextSections,
        },
      };
    });
  }, [hasActiveSearch]);

  useEffect(() => {
    const prevKw = prevKeywordActiveRef.current;
    const prevSem = prevSemanticActiveRef.current;
    if (prevKw === hasActiveKeyword && prevSem === hasActiveSemantic) return;
    prevKeywordActiveRef.current = hasActiveKeyword;
    prevSemanticActiveRef.current = hasActiveSemantic;

    setUiStateByMode((prev) => {
      const nextSections = { ...prev.search.collapsedSections };
      if (hasActiveSemantic && !hasActiveKeyword) {
        nextSections.semantic = false;
        nextSections.keyword = true;
      } else if (hasActiveKeyword && !hasActiveSemantic) {
        nextSections.keyword = false;
        nextSections.semantic = true;
      } else if (hasActiveKeyword && hasActiveSemantic) {
        if (!prevSem && hasActiveSemantic) {
          nextSections.semantic = false;
          nextSections.keyword = true;
        } else if (!prevKw && hasActiveKeyword) {
          nextSections.keyword = false;
          nextSections.semantic = true;
        }
      } else if (prevSem && !prevKw) {
        nextSections.semantic = false;
        nextSections.keyword = true;
      } else {
        nextSections.keyword = false;
        nextSections.semantic = true;
      }
      return {
        ...prev,
        search: {
          ...prev.search,
          collapsedSections: nextSections,
        },
      };
    });
  }, [hasActiveKeyword, hasActiveSemantic]);

  const clearTransitionTimers = () => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    if (raf1Ref.current !== null) {
      window.cancelAnimationFrame(raf1Ref.current);
      raf1Ref.current = null;
    }
    if (raf2Ref.current !== null) {
      window.cancelAnimationFrame(raf2Ref.current);
      raf2Ref.current = null;
    }
  };

  useEffect(() => clearTransitionTimers, []);

  const handleModeChange = (nextMode: SidebarMode) => {
    if (nextMode === activeMode) return;
    clearTransitionTimers();

    setTransitionState({ from: activeMode, to: nextMode, slid: false });
    // Double-rAF ensures the browser paints the initial transform before enabling the CSS transition.
    raf1Ref.current = window.requestAnimationFrame(() => {
      raf1Ref.current = null;
      raf2Ref.current = window.requestAnimationFrame(() => {
        raf2Ref.current = null;
        setTransitionState((prev) => (prev ? { ...prev, slid: true } : null));
      });
    });
    transitionTimerRef.current = window.setTimeout(() => {
      setTransitionState(null);
      transitionTimerRef.current = null;
    }, 340);

    if (onChangeSidebarMode) {
      onChangeSidebarMode(nextMode);
    } else {
      setInternalMode(nextMode);
    }
  };

  const isTransitioning = transitionState !== null;
  const showExplorePanel = activeMode === 'explore' || isTransitioning;
  const showSearchPanel = activeMode === 'search' || isTransitioning;
  const trackMode = transitionState
    ? transitionState.slid
      ? transitionState.to
      : transitionState.from
    : activeMode;

  const fallbackPanelData: SidebarPanelData = {
    ascpPathFacets: props.ascpPathFacets,
    availableBloomLevels: props.availableBloomLevels,
    bloomCounts: props.bloomCounts,
    difficultyCount: props.difficultyCount,
    markCounts: props.markCounts,
    loadedCount: props.loadedCount,
    facetsLoading: props.facetsLoading,
  };
  const explorePanelData = props.explorePanelData ?? fallbackPanelData;
  const searchPanelData = props.searchPanelData ?? fallbackPanelData;

  return (
    <aside className="flex flex-col gap-4">
      <Card className="p-3">
        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Sidebar mode">
          <Button
            type="button"
            variant="outline"
            size="sm"
            role="tab"
            aria-selected={activeMode === 'explore'}
            onClick={() => handleModeChange('explore')}
            className={cn(
              'w-full',
              activeMode === 'explore' &&
                'bg-[var(--cream-surface)] text-[var(--cream-text)] border-[var(--cream-border)] hover:bg-[var(--cream-surface-hover)] font-semibold',
            )}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Explore
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            role="tab"
            aria-selected={activeMode === 'search'}
            onClick={() => handleModeChange('search')}
            className={cn(
              'w-full',
              activeMode === 'search' &&
                'bg-[var(--cream-surface)] text-[var(--cream-text)] border-[var(--cream-border)] hover:bg-[var(--cream-surface-hover)] font-semibold',
            )}
          >
            <Search className="h-3.5 w-3.5" />
            Search
          </Button>
        </div>
      </Card>

      <div className={cn(isTransitioning && '-mx-1 px-1 overflow-x-hidden')}>
        <div
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && e.propertyName === 'transform' && transitionState?.slid) {
              clearTransitionTimers();
              setTransitionState(null);
            }
          }}
          className={cn(
            'flex items-start',
            transitionState?.slid
              ? 'transition-transform duration-300 ease-in-out'
              : 'transition-none',
            isTransitioning ? 'w-[200%]' : 'w-full',
            isTransitioning && trackMode === 'search' ? '-translate-x-1/2' : 'translate-x-0',
          )}
        >
          {showExplorePanel && (
            <div
              aria-hidden={activeMode !== 'explore'}
              className={cn(
                isTransitioning ? 'w-1/2 shrink-0' : 'w-full',
                activeMode !== 'explore' && 'pointer-events-none',
              )}
            >
              <FilterSidebarPanel
                {...props}
                {...explorePanelData}
                mode="explore"
                uiState={uiStateByMode.explore}
                onUpdateUiState={(updater) =>
                  setUiStateByMode((prev) => ({
                    ...prev,
                    explore: updater(prev.explore),
                  }))
                }
                filters={resolvedExploreFilters}
                onUpdateFilters={resolvedUpdateExploreFilters}
              />
            </div>
          )}
          {showSearchPanel && (
            <div
              aria-hidden={activeMode !== 'search'}
              className={cn(
                isTransitioning ? 'w-1/2 shrink-0' : 'w-full',
                activeMode !== 'search' && 'pointer-events-none',
              )}
            >
              <FilterSidebarPanel
                {...props}
                {...searchPanelData}
                mode="search"
                uiState={uiStateByMode.search}
                onUpdateUiState={(updater) =>
                  setUiStateByMode((prev) => ({
                    ...prev,
                    search: updater(prev.search),
                  }))
                }
                filters={resolvedSearchFilters}
                onUpdateFilters={resolvedUpdateSearchFilters}
              />
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
