import type { Pool } from 'pg';
import type { ClaimBlock, ClaimSnapshot } from '../shared/browser-claims.ts';

/**
 * The page's own record of what it said and where.
 *
 * One row per block, all of a snapshot written together under one id, so a pin can only ever point
 * into the reading it came from. The newest snapshot of a tab is the one the window draws: a page
 * that has scrolled or changed has new positions, and the old ones are history.
 */
export function createBrowserClaims(pool: Pool, ownerId: string) {
  return {
    /** Keeps one reading of one page. Returns how many blocks it recorded. */
    async record(snapshot: ClaimSnapshot): Promise<number> {
      const blocks = snapshot.blocks.filter((block) => block.text.trim() !== '');
      if (blocks.length === 0) return 0;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          'INSERT INTO browser_claim_snapshots (owner_id,browser_id,tab_id,url,page_width,page_height,scroll_x,scroll_y,taken_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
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
        for (const block of blocks) {
          await client.query(
            'INSERT INTO browser_claim_blocks (owner_id,snapshot_id,text,x,y,w,h) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [ownerId, snapshotId, block.text, block.x, block.y, block.w, block.h],
          );
        }
        await client.query('COMMIT');
        return blocks.length;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    /** The newest reading of a tab, or nothing when the page has never been read. */
    async latest(
      tabId: string,
    ): Promise<(Omit<ClaimSnapshot, 'blocks'> & { blocks: ClaimBlock[] }) | undefined> {
      const { rows } = await pool.query(
        `SELECT id,url,page_width,page_height,scroll_x,scroll_y,taken_at,browser_id
           FROM browser_claim_snapshots
          WHERE owner_id=$1 AND tab_id=$2
          ORDER BY taken_at DESC, id DESC LIMIT 1`,
        [ownerId, tabId],
      );
      const head = rows[0];
      if (!head) return undefined;
      const blocks = await pool.query(
        'SELECT text,x,y,w,h FROM browser_claim_blocks WHERE owner_id=$1 AND snapshot_id=$2 ORDER BY y,x',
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
