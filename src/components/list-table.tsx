"use client";

// The table of one list. It scrolls inside the page; its header and first column stay in place.

import { canSort, columnOf, NOT_STATED, recordOf, type Column, type List, type ListKey, type ListView } from "@/lib/database/lists";
import { cellText, checkedOn, hostOf, webLinks, type Row } from "@/lib/database/rows";
import { Parts } from "./record-panel";
import { Status } from "./status-meter";

export const rowKey = (list: ListKey, row: Row): string => { const own = recordOf(list, row); return own ? `${own.list}:${own.id}` : row.name; };

/** Columns the design keeps narrow. */
const NARROW = ["country", "geography", "check_size", "amount"];
const None = () => <span className="whitespace-nowrap text-muted">{NOT_STATED}</span>;

function External({ url, name, children }: { url: string; name: string; children: string }) {
  return <a href={url} target="_blank" rel="noopener noreferrer" className="quiet" onClick={(e) => e.stopPropagation()}>{children}<span className="sr-only"> of {name}</span></a>;
}

/** Unknown is shown in grey as "Not stated", never as "No". */
function Cell({ row, column, list }: { row: Row; column: Column; list: List }) {
  const text = cellText(row, column.key);
  if (column.key === "partner_and_role") {
    const [partner, role] = [cellText(row, "partner"), cellText(row, "role")];
    if (!partner && !role) return <None />;
    return <>{partner && <span className="cut strong">{partner}</span>}{role && <span className="cut sub">{role}</span>}</>;
  }
  if (!text || text === NOT_STATED) return <None />;
  if (column.key === "email_status") return <Status value={text} />;
  if (column.key === "checked_at") return <span className="whitespace-nowrap text-muted">{checkedOn(text)}</span>;
  if (!list.linked?.includes(column.key)) return <span className={`cut ${NARROW.includes(column.key) ? "narrow" : ""}`}>{text}</span>;
  const urls = webLinks(text);
  if (urls.length === 0) return <span className="cut"><Parts text={text} className="quiet" /></span>;
  return <span className="cut">{urls.map((url) => <External key={url} url={url} name={row.name}>{column.label}</External>)}</span>;
}

/** The web links of the row: a cell can hold several. The side panel has them all. */
function Links({ row, list }: { row: Row; list: List }) {
  const links = list.links.flatMap((key) => {
    const urls = webLinks(cellText(row, key));
    return urls.slice(0, 5).map((url, i) => ({ url, label: urls.length > 1 ? `${columnOf(list, key).label} ${i + 1}` : columnOf(list, key).label }));
  });
  if (links.length === 0) return <span className="text-muted">None</span>;
  return <span className="flex gap-3 whitespace-nowrap">{links.map((l) => <External key={l.url + l.label} url={l.url} name={row.name}>{l.label}</External>)}</span>;
}

/** The website under the name. */
function Website({ row }: { row: Row }) {
  const text = cellText(row, "website");
  const [url] = webLinks(text);
  return <span className="cut sub">{url ? <External url={url} name={row.name}>{hostOf(url)}</External> : (text ?? "No website")}</span>;
}

interface Props {
  list: List;
  view: ListView;
  rows: Row[];
  /** Key of the record in the side panel. */
  open: string | null;
  onSort: (column: Column) => void;
  onOpen: (row: Row) => void;
}

export function ListTable({ list, view, rows, open, onSort, onOpen }: Props) {
  const shown = list.shown.map((key) => columnOf(list, key));
  const emails = view.list !== "enrichment";
  const align = (key: string) => (key === "score" ? "num" : undefined);
  return (
    <table>
      <thead>
        <tr>
          {[columnOf(list, "name"), ...shown].map((col) => {
            const head = list.heads?.[col.key] ?? col.label;
            const sorted = view.sort === col.key;
            return (
              <th key={col.key} scope="col" className={align(col.key)} aria-sort={sorted ? (view.desc ? "descending" : "ascending") : undefined}>
                {canSort(list, col.key) ? <button type="button" onClick={() => onSort(col)}>{head}<span aria-hidden>{sorted ? (view.desc ? "↓" : "↑") : "↕"}</span></button> : head}
              </th>
            );
          })}
          {emails && <th scope="col">Emails</th>}
          {list.links.length > 0 && <th scope="col">Links</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const key = rowKey(view.list, r);
          const text = emails && cellText(r, "emails");
          return (
            <tr key={key} data-record onClick={() => onOpen(r)} className={key === open ? "open" : undefined}>
              <td><button type="button" className="cut strong text-left">{r.name}</button><Website row={r} /></td>
              {shown.map((col) => <td key={col.key} className={align(col.key)}><Cell row={r} column={col} list={list} /></td>)}
              {emails && <td>{text ? <span className="cut"><Parts text={text} className="quiet" /></span> : <span className="text-muted">None</span>}</td>}
              {list.links.length > 0 && <td><Links row={r} list={list} /></td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
