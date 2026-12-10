import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { isAdmin } from "@/lib/admin";
import AdminLogin from "@/components/AdminLogin";
import DiscoveryControls from "@/components/DiscoveryControls";
import DiscoveryRowActions from "@/components/DiscoveryRowActions";
import { getSettings, monthSpendUsd } from "@/lib/discovery";
import { buildQueries, MODEL_PRICES } from "@/lib/discovery-rules";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI Job Discovery Centre — Admin", robots: { index: false, follow: false } };

const STATUS_LABEL = {
  NEW: "New",
  INVITED: "Awaiting customer confirmation",
  CONFIRMED: "Verified",
  DUPLICATE: "Duplicate",
  EXPIRED: "Expired",
  REJECTED: "Not a request",
  PENDING: "Waiting for AI",
};
const PAGE_SIZE = 40;

function Tile({ label, value, href, accent = "text-gray-900" }) {
  const body = (
    <>
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${accent}`}>{value}</p>
    </>
  );
  return href ? (
    <Link href={href} className="card block p-4 hover:border-brand-300">{body}</Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}

function Bars({ title, rows }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="card p-4">
      <p className="font-semibold">{title}</p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-gray-500">Nothing yet.</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {rows.map((r) => (
            <li key={r.label}>
              <Link href={r.href} className="flex items-center gap-2 text-sm hover:text-brand-700">
                <span className="w-32 shrink-0 truncate">{r.label}</span>
                <span className="h-2 rounded bg-brand-500" style={{ width: `${(r.n / max) * 100}%`, minWidth: 4 }} />
                <span className="text-gray-500">{r.n}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default async function DiscoveryPage({ searchParams }) {
  if (!isAdmin()) return <AdminLogin />;

  const f = {
    status: String(searchParams?.status || ""),
    city: String(searchParams?.city || ""),
    cat: String(searchParams?.cat || ""),
    q: String(searchParams?.q || "").trim().slice(0, 80),
    page: Math.max(1, Number(searchParams?.page) || 1),
  };
  const qs = (patch) => {
    const p = new URLSearchParams();
    const m = { ...f, page: 1, ...patch };
    for (const [k, v] of Object.entries(m)) if (v && !(k === "page" && v === 1)) p.set(k, v);
    const s = p.toString();
    return "/admin/discovery" + (s ? "?" + s : "");
  };

  // The default list is real opportunities (new, invited, verified). Duplicates,
  // rejected and pending rows are counted and listed only when asked for.
  const where = {
    ...(f.status ? { status: f.status } : { status: { in: ["NEW", "INVITED", "CONFIRMED"] } }),
    ...(f.city ? { city: f.city } : {}),
    ...(f.cat ? { categoryId: f.cat } : {}),
    ...(f.q
      ? {
          OR: [
            { snippet: { contains: f.q, mode: "insensitive" } },
            { title: { contains: f.q, mode: "insensitive" } },
            { searchTitle: { contains: f.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const real = { status: { in: ["NEW", "INVITED", "CONFIRMED", "EXPIRED"] } };

  const [settings, spent, byStatus, total, today, byCity, byCat, rows, count, runs, cats] = await Promise.all([
    getSettings(),
    monthSpendUsd(),
    prisma.discoveryOpportunity.groupBy({ by: ["status"], _count: true }),
    prisma.discoveryOpportunity.count({ where: real }),
    prisma.discoveryOpportunity.count({ where: { ...real, discoveredAt: { gte: dayStart } } }),
    prisma.discoveryOpportunity.groupBy({
      by: ["city"], where: { ...real, city: { not: null } }, _count: true, orderBy: { _count: { city: "desc" } }, take: 10,
    }),
    prisma.discoveryOpportunity.groupBy({
      by: ["categoryId"], where: { ...real, categoryId: { not: null } }, _count: true, orderBy: { _count: { categoryId: "desc" } }, take: 10,
    }),
    prisma.discoveryOpportunity.findMany({ where, orderBy: { discoveredAt: "desc" }, skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    prisma.discoveryOpportunity.count({ where }),
    prisma.discoveryRun.findMany({ orderBy: { startedAt: "desc" }, take: 10 }),
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);

  const n = Object.fromEntries(byStatus.map((s) => [s.status, s._count]));
  const catName = Object.fromEntries(cats.map((c) => [c.id, c.name]));
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const lastRun = runs[0];

  return (
    <div className="container-page py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">AI Job Discovery Centre</h1>
          <p className="text-sm text-gray-500">
            Public posts where someone in Nigeria is looking for an artisan, found by search and sorted by AI. Pilot: gig requests only.
          </p>
        </div>
        <Link href="/admin" className="btn-ghost">← Admin</Link>
      </div>

      <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        These are <strong>opportunities, not jobs</strong>. Nothing here is published or sent to artisans. Use <strong>Invite</strong> to get a
        reply you post yourself under the original post. When the person posts their job through your link, it shows here as <strong>Verified</strong>.
      </div>

      <DiscoveryControls
        paused={settings.paused}
        settings={{
          queriesPerRun: settings.queriesPerRun,
          maxAgeDays: settings.maxAgeDays,
          monthlyBudgetUsd: settings.monthlyBudgetUsd,
          model: settings.model,
        }}
        models={Object.keys(MODEL_PRICES)}
        spent={spent}
        totalPhrases={buildQueries().length}
        lastRun={lastRun ? { status: lastRun.status, startedAt: lastRun.startedAt.toISOString(), error: lastRun.error } : null}
      />

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Tile label="Total opportunities" value={total} href={qs({ status: "" })} />
        <Tile label="Found today" value={today} />
        <Tile label="New" value={n.NEW || 0} href={qs({ status: "NEW" })} accent="text-brand-700" />
        <Tile label="Awaiting confirmation" value={n.INVITED || 0} href={qs({ status: "INVITED" })} accent="text-amber-600" />
        <Tile label="Verified" value={n.CONFIRMED || 0} href={qs({ status: "CONFIRMED" })} accent="text-green-700" />
        <Tile label="Duplicates" value={n.DUPLICATE || 0} href={qs({ status: "DUPLICATE" })} />
        <Tile label="Expired" value={n.EXPIRED || 0} href={qs({ status: "EXPIRED" })} />
        <Tile label="Not a request" value={n.REJECTED || 0} href={qs({ status: "REJECTED" })} />
        <Tile label="Waiting for AI" value={n.PENDING || 0} href={qs({ status: "PENDING" })} />
        <Tile label="Spent this month" value={`$${spent.toFixed(2)}`} />
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <Bars title="By city" rows={byCity.map((c) => ({ label: c.city, n: c._count, href: qs({ city: c.city }) }))} />
        <Bars
          title="By trade"
          rows={byCat.map((c) => ({ label: catName[c.categoryId] || "Unknown", n: c._count, href: qs({ cat: c.categoryId }) }))}
        />
      </div>

      <form method="get" className="mt-6 flex flex-wrap items-end gap-2">
        <div>
          <label className="label">Search</label>
          <input name="q" defaultValue={f.q} className="input" placeholder="e.g. Lekki, leaking" />
        </div>
        <div>
          <label className="label">Status</label>
          <select name="status" defaultValue={f.status} className="input">
            <option value="">Opportunities (new, invited, verified)</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">City</label>
          <input name="city" defaultValue={f.city} className="input" placeholder="Lagos" />
        </div>
        <div>
          <label className="label">Trade</label>
          <select name="cat" defaultValue={f.cat} className="input">
            <option value="">All trades</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <button className="btn-primary">Filter</button>
        <Link href="/admin/discovery" className="btn-ghost">Clear</Link>
      </form>

      <p className="mt-4 text-sm text-gray-500">
        {count} shown{pages > 1 ? ` · page ${f.page} of ${pages}` : ""}
      </p>
      {rows.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
          Nothing here yet. {settings.paused ? "Discovery is paused. Press Resume or Run now." : "The next scheduled run will add to this."}
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {rows.map((o) => (
            <li key={o.id} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-gray-900">{o.title || o.searchTitle}</p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {[catName[o.categoryId], [o.area, o.city, o.state].filter(Boolean).join(", ") || "Location not stated", o.sourceSite]
                      .filter(Boolean)
                      .join(" · ")}
                    {" · "}found {o.discoveredAt.toLocaleDateString("en-GB")}
                    {" · "}posted {o.postedAt ? o.postedAt.toLocaleDateString("en-GB") : "date not shown"}
                  </p>
                  <p className="mt-2 text-sm text-gray-700">&ldquo;{o.snippet}&rdquo;</p>
                  {o.aiReason && (
                    <p className="mt-1 text-xs text-gray-500">
                      AI: {o.kind.toLowerCase()} · {Math.round((o.confidence || 0) * 100)}% sure · {o.aiReason}
                    </p>
                  )}
                  <a
                    href={o.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="mt-1 inline-block text-sm text-brand-700 hover:underline"
                  >
                    Open the original post ↗
                  </a>
                </div>
                <div className="text-right">
                  <span className="inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">
                    {STATUS_LABEL[o.status] || o.status}
                  </span>
                  {o.jobRequestId && (
                    <Link href={`/jobs/${o.jobRequestId}`} className="mt-2 block text-sm text-green-700 hover:underline">
                      View their job →
                    </Link>
                  )}
                  <DiscoveryRowActions id={o.id} status={o.status} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-4 flex gap-2">
          {f.page > 1 && <Link className="btn-outline" href={qs({ page: f.page - 1 })}>← Newer</Link>}
          {f.page < pages && <Link className="btn-outline" href={qs({ page: f.page + 1 })}>Older →</Link>}
        </div>
      )}

      <section className="mt-10">
        <h2 className="text-lg font-bold">Search log</h2>
        <p className="text-sm text-gray-500">The last 10 runs. Each run searches the next slice of phrases and sorts what it finds.</p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                {["When", "How", "Result", "Searches", "Results", "New", "Duplicates", "Not requests", "Seen before", "AI calls", "Cost", "Notes"].map((h) => (
                  <th key={h} className="px-3 py-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {runs.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap px-3 py-2">{r.startedAt.toLocaleString("en-GB")}</td>
                  <td className="px-3 py-2">{r.trigger === "manual" ? "Run now" : "Scheduled"}</td>
                  <td className="px-3 py-2 font-medium">{r.status}</td>
                  <td className="px-3 py-2">{r.searchCalls}/{r.queries}</td>
                  <td className="px-3 py-2">{r.results}</td>
                  <td className="px-3 py-2">{r.newCount}</td>
                  <td className="px-3 py-2">{r.duplicateCount}</td>
                  <td className="px-3 py-2">{r.rejectedCount}</td>
                  <td className="px-3 py-2">{r.seenAgain}</td>
                  <td className="px-3 py-2">{r.aiCalls}</td>
                  <td className="px-3 py-2">${r.costUsd.toFixed(3)}</td>
                  <td className="max-w-xs whitespace-pre-line px-3 py-2 text-xs text-gray-500">
                    {[r.error, r.log].filter(Boolean).join("\n") || "—"}
                  </td>
                </tr>
              ))}
              {runs.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-3 py-4 text-center text-gray-500">No runs yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
