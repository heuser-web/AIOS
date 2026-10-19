'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Artifact } from '@aios/agents/events';
import { useJarvisStore } from '@/lib/jarvis/store';
import { FileDiff, FileText, GitBranch, ListChecks, Table2, Terminal } from './icons';
import { useController } from './ui';

export const ARTIFACT_ICON = { diff: FileDiff, report: FileText, log: Terminal, table: Table2, checklist: ListChecks } as const;

function DiffView({ artifact }: { artifact: Artifact }) {
  const lines = useMemo(() => artifact.body.split('\n'), [artifact.body]);
  // "Live diff generation": a freshly drafted patch writes itself in line by line.
  const fresh = artifact.meta?.live === true && Date.now() - artifact.createdAt < 4_000;
  const [shown, setShown] = useState(fresh ? 0 : lines.length);
  useEffect(() => {
    if (!fresh) {
      setShown(lines.length);
      return;
    }
    setShown(0);
    const total = lines.length;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const next = Math.min(total, Math.ceil(((performance.now() - started) / 1400) * total));
      setShown(next);
      if (next >= total) window.clearInterval(timer);
    }, 50);
    return () => window.clearInterval(timer);
  }, [artifact.id, fresh, lines.length]);
  return (
    <pre className="diff" aria-label="Unified diff">
      {lines.slice(0, shown).map((line, i) => {
        const kind = line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') ? 'file' : line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('\\') ? 'meta' : 'ctx';
        return (
          <span key={i} className={`diff-line diff-${kind}`}>
            {line || ' '}
            {'\n'}
          </span>
        );
      })}
      {shown < lines.length && <span className="diff-cursor" aria-hidden>▍</span>}
    </pre>
  );
}

function TableView({ body }: { body: string }) {
  const rows = body.split('\n').filter(Boolean).map((line) => line.split('\t'));
  const [head, ...rest] = rows;
  return (
    <div className="table-wrap">
      <table>
        {head && (
          <thead>
            <tr>{head.map((cell, i) => <th key={i}>{cell}</th>)}</tr>
          </thead>
        )}
        <tbody>
          {rest.map((row, r) => (
            <tr key={r}>{row.map((cell, c) => <td key={c}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LogView({ body }: { body: string }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [body]);
  return (
    <pre ref={ref} className="log">
      {body.split('\n').map((line, i) => (
        <span key={i} className={/✖|fail|error/i.test(line) && !/fail 0\b/.test(line) ? 'log-bad' : /✔|pass\b|ok\b/.test(line) ? 'log-ok' : ''}>
          {line}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

/** Checklists, counsel and playbooks: labelled lines become rows, dashes become bullets, blank lines split sections. */
function ChecklistView({ body, counsel }: { body: string; counsel: boolean }) {
  const lines = body.split('\n');
  const nodes: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (!bullets.length) return;
    nodes.push(
      <ul key={`ul-${nodes.length}`} className="checklist-bullets">
        {bullets.map((b, i) => <li key={i}>{b}</li>)}
      </ul>,
    );
    bullets = [];
  };
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      return;
    }
    const bullet = /^\s*[-•*]\s+(.*)$/.exec(line);
    if (bullet) {
      bullets.push(bullet[1] as string);
      return;
    }
    flush();
    const labelled = /^([A-Za-z][A-Za-z ]{1,24}):\s+(.*)$/.exec(line);
    if (labelled) {
      const label = (labelled[1] as string).toLowerCase();
      nodes.push(
        <p key={i} className={`checklist-line${counsel && label === 'verdict' ? ' is-verdict' : ''}${counsel && label === 'next' ? ' is-next' : ''}`}>
          <span className="checklist-label">{labelled[1]}</span> {labelled[2]}
        </p>,
      );
      return;
    }
    nodes.push(<p key={i} className={/^[A-Z][^.]{0,40}$/.test(line) && !line.includes('“') ? 'checklist-head' : 'checklist-line'}>{line}</p>);
  });
  flush();
  return <div className={`checklist${counsel ? ' is-counsel' : ''}`}>{nodes}</div>;
}

export function ArtifactViewer({ artifact }: { artifact: Artifact }) {
  const controller = useController();
  const project = useJarvisStore((s) => (artifact.project ? s.portfolio?.projects.find((p) => p.id === artifact.project)?.name ?? artifact.project : null));
  const outboxId = typeof artifact.meta?.outboxId === 'string' ? artifact.meta.outboxId : null;
  const applied = useJarvisStore((s) => (outboxId ? s.status?.outbox.find((o) => o.id === outboxId)?.applied ?? false : false));
  return (
    <div className={`artifact artifact-${artifact.kind}`}>
      <div className="artifact-head">
        <span className="artifact-title">{artifact.title}</span>
        {project && <span className="chip">{project}</span>}
        {outboxId && (
          <button type="button" className="gate" disabled={applied} onClick={() => void controller?.submit(`Apply the patch to ${project ?? 'the project'}`, 'palette')} title="Writes the patch into the repo — asks for authorization first">
            <GitBranch size={11} aria-hidden /> {applied ? 'Applied' : 'Apply to repo…'}
          </button>
        )}
      </div>
      {artifact.kind === 'diff' && <DiffView artifact={artifact} />}
      {artifact.kind === 'table' && <TableView body={artifact.body} />}
      {artifact.kind === 'log' && <LogView body={artifact.body} />}
      {artifact.kind === 'report' && <pre className="report">{artifact.body}</pre>}
      {artifact.kind === 'checklist' && <ChecklistView body={artifact.body} counsel={artifact.meta?.counsel === true} />}
    </div>
  );
}
