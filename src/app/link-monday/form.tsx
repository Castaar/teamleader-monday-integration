"use client";

import { useState } from "react";

interface Option {
  id: string;
  label: string;
}

export default function LinkMondayForm({ options, account }: { options: Option[]; account: string }) {
  const [userId, setUserId] = useState("");
  const [token, setToken] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "done" | "error">("idle");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("saving");
    try {
      const res = await fetch("/api/monday/link-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, teamleaderUserId: userId, mondayApiToken: token }),
      });
      if (!res.ok) throw new Error(await res.text());
      setStatus("done");
      setToken("");
    } catch {
      setStatus("error");
    }
  }

  return (
    <form onSubmit={handleSubmit} style={{ marginTop: 24, display: "flex", flexDirection: "column", gap: 12, maxWidth: 400 }}>
      <label>
        Ik ben:
        <select
          required
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          style={{ display: "block", width: "100%", padding: 8, marginTop: 4 }}
        >
          <option value="">Kies je naam...</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Monday API-token:
        <input
          required
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="eyJhbGci..."
          style={{ display: "block", width: "100%", padding: 8, marginTop: 4 }}
        />
      </label>
      <button
        type="submit"
        disabled={status === "saving"}
        style={{ padding: "10px 20px", background: "#FF5B5B", color: "white", border: "none", borderRadius: 8, fontWeight: 600 }}
      >
        {status === "saving" ? "Opslaan..." : "Opslaan"}
      </button>
      {status === "done" && <p style={{ color: "green" }}>Gekoppeld!</p>}
      {status === "error" && <p style={{ color: "red" }}>Mislukt, probeer opnieuw.</p>}
    </form>
  );
}
