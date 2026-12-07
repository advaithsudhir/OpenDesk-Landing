"use client";

import Link from "next/link";
import { useState } from "react";
import { setDemoStatus } from "../actions";
import styles from "../internal.module.css";
import type { DemoRequest } from "./page";

const STATUSES = ["new", "contacted", "converted", "closed"];

export default function DemoRow({ r, received }: { r: DemoRequest; received: string }) {
  const [status, setStatus] = useState(r.status);
  const [error, setError] = useState<string | null>(null);
  return (
    <tr>
      <td>{received}</td>
      <td>{r.name}</td>
      <td>
        {r.lab_name}
        <div className={styles.small}>{r.city}</div>
      </td>
      <td>
        <a href={`mailto:${r.email}`}>{r.email}</a>
        <div className={styles.small}>
          <a href={`tel:${r.phone.replace(/\s+/g, "")}`}>{r.phone}</a>
        </div>
      </td>
      <td>{r.cases_per_month ?? "—"}</td>
      <td>
        <select
          aria-label={`Status of ${r.lab_name}`}
          value={status}
          onChange={async (e) => {
            const next = e.target.value;
            const prev = status;
            setStatus(next);
            setError(null);
            const res = await setDemoStatus(r.id, next);
            if (!res.ok) {
              setStatus(prev);
              setError(res.error);
            }
          }}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {error && <div className={styles.bad}>{error}</div>}
      </td>
      <td>
        {r.lab_id ? <Link href={`/internal/labs/${r.lab_id}`}>Open lab</Link> : <Link href={`/internal/labs/new?demo=${r.id}`}>Create lab from this</Link>}
      </td>
    </tr>
  );
}
