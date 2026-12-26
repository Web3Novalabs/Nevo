import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { apiClient } from '@/lib/api-client';
import { parseApiError } from '@/lib/errors';

export type PoolStatus =
  'Active' | 'Paused' | 'Completed' | 'Cancelled' | 'Disbursed' | 'Closed';
export type SortOption = 'newest' | 'most_raised' | 'goal_low';

export interface Pool {
  id: string;
  title: string;
  description: string;
  category: string;
  status: PoolStatus;
  target: number;
  raised: number;
  imageColor: string;
  creator?: string;
  createdAt?: string;
  tokenAddress?: string;
  donorCount?: number;
  applicationDeadline?: string | null;
}

interface PoolFilters {
  search: string;
  categories: string[];
  statuses: PoolStatus[];
  minTarget?: number | null;
  maxTarget?: number | null;
  dateFrom?: string | null;
  dateTo?: string | null;
}

interface PoolsState {
  pools: Pool[];
  filters: PoolFilters;
  sortBy: SortOption;
  loading: boolean;
  poolLoading: boolean;
  poolNotFound: boolean;
  error: string | null;
  currentPool: Pool | null;
  setPools: (pools: Pool[]) => void;
  setLoading: (loading: boolean) => void;
  fetchPools: (filters?: Partial<PoolFilters>) => Promise<void>;
  fetchPool: (id: number) => Promise<Pool | null>;
  setSearch: (search: string) => void;
  toggleCategory: (category: string) => void;
  toggleStatus: (status: PoolStatus) => void;
  setSortBy: (sortBy: SortOption) => void;
  clearFilters: () => void;
  filteredPools: () => Pool[];
}

const DEFAULT_FILTERS: PoolFilters = {
  search: '',
  categories: [],
  statuses: [],
  minTarget: null,
  maxTarget: null,
  dateFrom: null,
  dateTo: null,
};

const DEFAULT_SORT: SortOption = 'newest';

export const usePoolsStore = create<PoolsState>()(
  persist(
    (set, get) => ({
      pools: [],
      filters: DEFAULT_FILTERS,
      sortBy: DEFAULT_SORT,
      loading: false,
      poolLoading: false,
      poolNotFound: false,
      error: null,
      currentPool: null,

      setPools: (pools) => set({ pools }),
      setLoading: (loading) => set({ loading }),

      fetchPools: async (filters?: Partial<PoolFilters>) => {
        set({ loading: true, error: null });
        try {
          // Merge provided filters with current store filters
          const currentFilters = get().filters;
          const mergedFilters = { ...currentFilters, ...filters };

          // Build params object for API request
          const params: Record<
            string,
            string | number | boolean | string[] | undefined
          > = {};
          if (mergedFilters.search) params.search = mergedFilters.search;
          if (mergedFilters.categories.length > 0)
            params.categories = mergedFilters.categories;
          if (mergedFilters.statuses.length > 0)
            params.statuses = mergedFilters.statuses;
          if (mergedFilters.minTarget != null)
            params.minTarget = mergedFilters.minTarget;
          if (mergedFilters.maxTarget != null)
            params.maxTarget = mergedFilters.maxTarget;
          if (mergedFilters.dateFrom) params.dateFrom = mergedFilters.dateFrom;
          if (mergedFilters.dateTo) params.dateTo = mergedFilters.dateTo;
          if (get().sortBy) params.sortBy = get().sortBy;

          const data = await apiClient.get<Pool[]>('/pools', { params });
          get().setPools(data);
          set({ loading: false });
        } catch (error) {
          set({
            error: parseApiError(error) || 'Failed to fetch pools',
            loading: false,
          });
        }
      },

      fetchPool: async (id: number) => {
        set({
          poolLoading: true,
          poolNotFound: false,
          error: null,
          currentPool: null,
        });
        try {
          const data = await apiClient.get<Pool>(`/pools/${id}`);
          set({ currentPool: data, poolLoading: false });
          return data;
        } catch (error) {
          set({
            error: parseApiError(error) || 'Failed to fetch pool',
            poolLoading: false,
            poolNotFound: (error as { status?: number })?.status === 404,
          });
          return null;
        }
      },

      setSearch: (search) =>
        set((s) => ({ filters: { ...s.filters, search } })),

      setPriceRange: (min?: number | null, max?: number | null) =>
        set((s) => ({
          filters: {
            ...s.filters,
            minTarget: min ?? null,
            maxTarget: max ?? null,
          },
        })),

      setDateRange: (from?: string | null, to?: string | null) =>
        set((s) => ({
          filters: { ...s.filters, dateFrom: from ?? null, dateTo: to ?? null },
        })),

      toggleCategory: (category) =>
        set((s) => ({
          filters: {
            ...s.filters,
            categories: s.filters.categories.includes(category)
              ? s.filters.categories.filter((c) => c !== category)
              : [...s.filters.categories, category],
          },
        })),

      toggleStatus: (status) =>
        set((s) => ({
          filters: {
            ...s.filters,
            statuses: s.filters.statuses.includes(status)
              ? s.filters.statuses.filter((st) => st !== status)
              : [...s.filters.statuses, status],
          },
        })),

      setSortBy: (sortBy) => set({ sortBy }),

      clearFilters: () => set({ filters: DEFAULT_FILTERS }),

      // TODO(#1747): send filters/sort to the server and sync them to the URL
      filteredPools: () => {
        const { pools, filters, sortBy } = get();
        const filtered = pools.filter((pool) => {
          const searchLower = filters.search.toLowerCase();
          const matchSearch =
            !filters.search ||
            pool.title.toLowerCase().includes(searchLower) ||
            pool.description.toLowerCase().includes(searchLower) ||
            pool.category.toLowerCase().includes(searchLower) ||
            (pool.creator && pool.creator.toLowerCase().includes(searchLower));
          const matchCategory =
            filters.categories.length === 0 ||
            filters.categories.includes(pool.category);
          const matchStatus =
            filters.statuses.length === 0 ||
            filters.statuses.includes(pool.status);
          const matchMinTarget =
            filters.minTarget == null ||
            pool.target >= (filters.minTarget ?? 0);
          const matchMaxTarget =
            filters.maxTarget == null ||
            pool.target <= (filters.maxTarget ?? Infinity);
          const createdTs = new Date(
            pool.createdAt ?? '1970-01-01'
          ).toISOString();
          const matchDateFrom =
            !filters.dateFrom || createdTs >= filters.dateFrom + 'T00:00:00Z';
          const matchDateTo =
            !filters.dateTo || createdTs <= filters.dateTo + 'T23:59:59Z';
          return (
            matchSearch &&
            matchCategory &&
            matchStatus &&
            matchMinTarget &&
            matchMaxTarget &&
            matchDateFrom &&
            matchDateTo
          );
        });

        return [...filtered].sort((a, b) => {
          if (sortBy === 'most_raised') {
            return b.raised - a.raised;
          }
          if (sortBy === 'goal_low') {
            return a.target - b.target;
          }
          const dateA = new Date(a.createdAt ?? '1970-01-01').getTime();
          const dateB = new Date(b.createdAt ?? '1970-01-01').getTime();
          return dateB - dateA;
        });
      },
    }),
    {
      name: 'nevo-pools',
      partialize: (state) => ({ filters: state.filters, sortBy: state.sortBy }),
    }
  )
);
