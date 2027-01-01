import type { Pool } from 'pg';
import type { ClaimBlock, ClaimSnapshot } from '../shared/browser-claims.ts';

/** How many readings of one tab are kept. Older ones are history nobody can pin against. */
const KEEP_READINGS = 20;

/**
 * The page's own record of what it said and where.
 *
 * One reading of a page is one row in the snapshots table plus one row per block, written in two
 * statements whatever the number of blocks: a browsing turn must not hold a pool client for
 * thousands of round trips. The newest reading of a tab is the one the window draws, and the ones
 * behind it are pruned, so a long session cannot grow the record without limit.
 */
export function createBrowserClaims(pool: Pool, ownerId: string) {
  return {
    /** Keeps one reading of one page. Returns how many blocks it recorded. */
    async record(snapshot: ClaimSnapshot): Promise<number> {
      const blocks = snapshot.blocks.filter((block) => block.text.trim() !== '');
      if (blocks.length === 0 || !snapshot.tabId) return 0;
      const { rows } = await pool.query(
        `INSERT INTO browser_claim_snapshots
           (owner_id,browser_id,tab_id,url,page_width,page_height,scroll_x,scroll_y,taken_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          ownerId,
          snapshot.browserId,
          snapshot.tabId,
          snapshot.url,
          snapshot.pageWidth,
          snapshot.pageHeight,
          snapshot.scrollX,
          snapshot.scrollY,
          snapshot.takenAt,
        ],
      );
      const snapshotId = rows[0]?.id as string | undefined;
      if (!snapshotId) throw new Error('The reading was not kept.');
      await pool.query(
        `INSERT INTO browser_claim_blocks (owner_id,snapshot_id,text,x,y,w,h)
         SELECT $1,$2,block.text,block.x,block.y,block.w,block.h
           FROM unnest($3::text[],$4::real[],$5::real[],$6::real[],$7::real[])
             AS block(text,x,y,w,h)`,
        [
          ownerId,
          snapshotId,
          blocks.map((block) => block.text),
          blocks.map((block) => block.x),
          blocks.map((block) => block.y),
          blocks.map((block) => block.w),
          blocks.map((block) => block.h),
        ],
      );
      await pool.query(
        `DELETE FROM browser_claim_snapshots
          WHERE owner_id=$1 AND tab_id=$2 AND id NOT IN (
            SELECT id FROM browser_claim_snapshots
             WHERE owner_id=$1 AND tab_id=$2
             /* The row's own insertion, never the caller's clock: a clock that steps back would make
                the newest reading look oldest and the prune would delete what it just wrote. */
             ORDER BY created_at DESC, id DESC LIMIT $3)`,
        [ownerId, snapshot.tabId, KEEP_READINGS],
      );
      return blocks.length;
    },

    /** The newest reading of a tab, or nothing when the page has never been read. */
    async latest(
      tabId: string,
    ): Promise<(Omit<ClaimSnapshot, 'blocks'> & { blocks: ClaimBlock[] }) | undefined> {
      if (!tabId) return undefined;
      const { rows } = await pool.query(
        `SELECT id,url,page_width,page_height,scroll_x,scroll_y,taken_at,browser_id
           FROM browser_claim_snapshots
          WHERE owner_id=$1 AND tab_id=$2
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [ownerId, tabId],
      );
      const head = rows[0];
      if (!head) return undefined;
      const blocks = await pool.query(
        `SELECT text,x,y,w,h FROM browser_claim_blocks
          WHERE owner_id=$1 AND snapshot_id=$2 ORDER BY y,x`,
        [ownerId, head.id],
      );
      return {
        browserId: String(head.browser_id),
        tabId,
        url: String(head.url),
        pageWidth: Number(head.page_width),
        pageHeight: Number(head.page_height),
        scrollX: Number(head.scroll_x),
        scrollY: Number(head.scroll_y),
        takenAt: new Date(head.taken_at).toISOString(),
        blocks: blocks.rows.map((row) => ({
          text: String(row.text),
          x: Number(row.x),
          y: Number(row.y),
          w: Number(row.w),
          h: Number(row.h),
        })),
      };
    },
  };
}

export type BrowserClaims = ReturnType<typeof createBrowserClaims>;
