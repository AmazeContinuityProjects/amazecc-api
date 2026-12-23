interface SharedCacheOptions<T> {
  /** How long a loaded value is handed out without asking again. */
  freshMs: number;
  /** How old a value may be when it stands in for a failed load. */
  staleMs: number;
  /** False for a value that should not be kept. */
  keep?: (value: T) => boolean;
}

/**
 * Remembers one public answer that is the same for everyone. Callers that
 * arrive together share a single load. Never use it for anything about a student.
 */
export function sharedCache<T>(load: () => Promise<T>, { freshMs, staleMs, keep = () => true }: SharedCacheOptions<T>): () => Promise<T> {
  let saved: { value: T; at: number } | null = null;
  let loading: Promise<T> | null = null;

  const refresh = async (): Promise<T> => {
    try {
      const value = await load();
      if (keep(value)) saved = { value, at: Date.now() };
      return value;
    } catch (err) {
      if (saved && Date.now() - saved.at < staleMs) return saved.value;
      throw err;
    } finally {
      loading = null;
    }
  };

  return () => {
    if (saved && Date.now() - saved.at < freshMs) return Promise.resolve(saved.value);
    return (loading ??= refresh());
  };
}
