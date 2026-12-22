import type { Database } from '@bunny.net/database-client';
import {
  CATALOG_SELECTS,
  batchResultsToRowSets,
  rowsToEntities,
} from '../../scripts/lib/catalog-db-rows.mjs';
import type { PageKey } from './sections';
import type { Collection, Episode, Link, LiveEntry, PageConfig, Work } from './types';

/** The typed entities one catalog is assembled from (see `assembleCatalog`). */
export interface CatalogParts {
  works: Work[];
  episodes: Episode[];
  links: Link[];
  collections: Collection[];
  pages: Map<PageKey, PageConfig>;
  live: LiveEntry[];
}

/**
 * Read every catalog table and rebuild the domain entities. The result feeds
 * `assembleCatalog`, so the site serves exactly the rows the admin and the
 * intake bot write. All reads happen in one batched transaction; the row ->
 * entity mapping lives in scripts/lib/catalog-db-rows.mjs and is shared with
 * every writer, so read and write shapes cannot drift apart.
 */
export async function readCatalogParts(db: Database): Promise<CatalogParts> {
  const statements = CATALOG_SELECTS.map((sql) => db.prepare(sql));
  const results = await db.batch(statements);
  return rowsToEntities(batchResultsToRowSets(results)) as unknown as CatalogParts;
}
