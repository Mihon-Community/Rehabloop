import { useEffect } from 'react';

/**
 * Prepares every `table.data-table` on the page for the stacked (card-per-row)
 * layout used on phones.
 *
 *  - Copies each column heading onto its cells as `data-label`, which the CSS
 *    prints before the value when the table collapses into cards.
 *  - Restates the table roles explicitly. Some browsers drop table semantics
 *    from an element whose `display` is changed away from `table`, which is
 *    exactly what the stacked layout does, so assistive technology would
 *    otherwise lose the row and column structure.
 *
 * It only adds attributes, never changes content, so it is safe to run on any
 * table, and a MutationObserver (child lists only) re-labels tables that appear
 * later, such as a chart's data table inside a tab or after a range change.
 */
export function useStackedTables(): void {
  useEffect(() => {
    const prepare = (table: HTMLTableElement) => {
      table.setAttribute('role', 'table');
      const headings = Array.from(table.querySelectorAll('thead th')).map(
        (th) => th.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      );
      table.querySelectorAll('thead, tbody, tfoot').forEach((group) => {
        group.setAttribute('role', 'rowgroup');
      });
      table.querySelectorAll('tr').forEach((row) => {
        row.setAttribute('role', 'row');
        Array.from(row.children).forEach((cell, column) => {
          const isHead = cell.tagName === 'TH';
          const inHeader = cell.closest('thead') !== null;
          cell.setAttribute(
            'role',
            inHeader ? 'columnheader' : isHead ? 'rowheader' : 'cell',
          );
          const label = headings[column];
          if (!inHeader && label && cell.getAttribute('data-label') !== label) {
            cell.setAttribute('data-label', label);
          }
        });
      });
    };

    const run = () => {
      document.querySelectorAll<HTMLTableElement>('table.data-table').forEach(prepare);
    };

    run();
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
}
