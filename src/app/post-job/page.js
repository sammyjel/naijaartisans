"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { CITIES } from "@/lib/constants";
import ArtisanReachPanel from "@/components/ArtisanReachPanel";

function PostJobForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, loading } = useAuth();

  // Context passed in from an artisan's "Request a quote" button.
  const fromName = params.get("name") || "";
  const fromCategory = params.get("category") || "";
  const fromCity = params.get("city") || "";

  // ── THE INTENT SPLIT ─────────────────────────────────────────────────────
  //
  // An artisan arriving here is doing one of two things, and until 2026-10-03
  // this page assumed the first: hiring somebody, or advertising themselves.
  // Six artisans did the second, which put adverts on the customer job board
  // and fed them to Google as JobPostings.
  //
  // This is a fork, NOT a role lock. An artisan who needs to hire another
  // artisan is a real customer — a plumber hiring an electrician — and blocking
  // that to tidy the board would break a genuine use case to fix a cosmetic one.
  //
  // Clicking "Request a quote" on an artisan's profile arrives with ?name=,
  // which is already an unambiguous intent to hire, so it skips the fork.
  const explicitHire = Boolean(fromName) || params.get("intent") === "hire";
  const [intent, setIntent] = useState(null); // null | "hire" | "promote"

  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ title: "", description: "", categoryId: "", city: "", budget: "" });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // What actually happened when the job was posted: the job id plus how many
  // artisans were really notified. Held in state so the confirmation can tell the
  // truth instead of the usual "we have notified artisans near you".
  const [posted, setPosted] = useState(null);

  useEffect(() => {
    fetch("/api/categories")
      .then((r) => r.json())
      .then((d) => setCategories(d.categories || []));
  }, []);

  // Pre-fill city from the artisan's city (or the user's), and title from the trade.
  useEffect(() => {
    const city = (fromCity && CITIES.includes(fromCity) && fromCity) || user?.city || "";
    setForm((f) => ({
      ...f,
      city: f.city || city,
      title: f.title || (fromCategory ? `${fromCategory} service needed` : ""),
    }));
  }, [user, fromCity, fromCategory]);

  // Pre-select the category once categories load and we have a trade name.
  useEffect(() => {
    if (!fromCategory || !categories.length) return;
    const match = categories.find((c) => c.name.toLowerCase() === fromCategory.toLowerCase());
    if (match) setForm((f) => ({ ...f, categoryId: f.categoryId || match.id }));
  }, [categories, fromCategory]);

  function update(k, v) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // ?opp= comes from a Discovery Centre invite: posting through it is the
        // poster confirming their own request (lib/discovery.js).
        body: JSON.stringify({ ...form, opp: params.get("opp") || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not post job.");
        return;
      }
      setPosted({
        held: Boolean(data.held),
        jobId: data.job.id,
        artisans: data.notified?.artisans ?? 0,
        eligible: data.notified?.eligible ?? 0,
      });
      router.refresh();
    } catch {
      setError("Network error.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="container-page py-12 text-center text-gray-500">Loading…</div>;

  if (!user)
    return (
      <div className="container-page py-12">
        <div className="card mx-auto max-w-md p-8 text-center">
          <h1 className="text-xl font-bold">Log in to post a job</h1>
          <p className="mt-2 text-gray-500">You need an account to post a job and receive quotes.</p>
          <div className="mt-4 flex justify-center gap-2">
            <Link href={`/login?next=${encodeURIComponent("/post-job")}`} className="btn-outline">Log in</Link>
            <Link href="/register" className="btn-primary">Sign up</Link>
          </div>
        </div>
      </div>
    );

  // Artisans choose a door first. Customers never see this.
  if (user.role === "ARTISAN" && !explicitHire && !intent)
    return (
      <div className="container-page py-10">
        <div className="card mx-auto max-w-2xl p-8">
          <h1 className="text-2xl font-bold">What would you like to do?</h1>
          <p className="mt-1 text-gray-500">
            You have an artisan account, so this page can go two ways.
          </p>

          <div className="mt-6 space-y-3">
            <button
              type="button"
              onClick={() => setIntent("hire")}
              className="w-full rounded-xl border border-gray-200 p-5 text-left transition hover:border-brand-300 hover:bg-brand-50"
            >
              <p className="font-bold text-gray-900">I want to hire someone</p>
              <p className="mt-1 text-sm text-gray-600">
                Post a job and receive quotes, the same as any customer. Use this even if the work
                is for your own business.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setIntent("promote")}
              className="w-full rounded-xl border border-gray-200 p-5 text-left transition hover:border-brand-300 hover:bg-brand-50"
            >
              <p className="font-bold text-gray-900">I want customers to find me</p>
              <p className="mt-1 text-sm text-gray-600">
                See the pages you already appear on and what would put you on more of them. The
                job board is for customers looking to hire — an advert posted there is not shown
                to them.
              </p>
            </button>
          </div>
        </div>
      </div>
    );

  if (intent === "promote")
    return (
      <div className="container-page py-10">
        <div className="card mx-auto max-w-2xl p-8">
          <button
            type="button"
            onClick={() => setIntent(null)}
            className="text-sm text-gray-500 hover:text-brand-700"
          >
            ← Back
          </button>
          <h1 className="mt-3 text-2xl font-bold">How customers find you</h1>
          <p className="mt-1 text-gray-500">
            Your reach comes from your listings, not from the job board.
          </p>
          <ArtisanReachPanel />
        </div>
      </div>
    );

  return (
    <div className="container-page py-10">
      <div className="card mx-auto max-w-2xl p-8">
        {intent === "hire" && (
          <button
            type="button"
            onClick={() => setIntent(null)}
            className="mb-3 block text-sm text-gray-500 hover:text-brand-700"
          >
            ← Back
          </button>
        )}
        <h1 className="text-2xl font-bold">Post a job</h1>
        <p className="mt-1 text-gray-500">Describe what you need. Artisans near you will send quotes.</p>

        {fromName && (
          <div className="mt-4 rounded-lg bg-brand-50 px-4 py-3 text-sm text-brand-800">
            Requesting a quote{fromCategory ? ` for ${fromCategory}` : ""}{fromCity ? ` in ${fromCity}` : ""}. <strong>{fromName}</strong> and other nearby artisans will be able to send you quotes.
          </div>
        )}

        {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        {posted?.held ? (
          /* lib/job-screen.js held it: it read like an advert, or came from an
             artisan account. Say so plainly and point at the profile, which is
             where an artisan actually gets found. */
          <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-5">
            <p className="text-lg font-bold text-amber-900">Thanks, we&apos;ve received your post.</p>
            <p className="mt-1 text-sm text-amber-900">
              Our team will check it before it goes on the job board. The job board is for people who
              need work done. If you are an artisan who wants customers to find you, your profile is
              the place: add your trade, a clear phone number and photos of your work.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href="/dashboard" className="btn-primary">Complete my profile</Link>
              <Link href="/jobs" className="btn-outline">See jobs I can quote for</Link>
            </div>
          </div>
        ) : posted ? (
          <div className="mt-6">
            <div className="rounded-xl border border-green-200 bg-green-50 p-5">
              <p className="text-lg font-bold text-green-900">Your job is live.</p>
              {posted.artisans > 0 ? (
                <p className="mt-1 text-sm text-green-800">
                  We notified <strong>{posted.artisans}</strong> matching{" "}
                  {posted.artisans === 1 ? "artisan" : "artisans"}. You will be notified here
                  and by email as they respond.
                </p>
              ) : (
                /* No promise is made when nothing was sent. An empty reassurance
                   here is exactly how a customer ends up waiting for quotes that
                   were never going to come. */
                <p className="mt-1 text-sm text-green-800">
                  We could not find a matching artisan in {form.city || "your city"} yet, so
                  nobody has been alerted. Your job stays on the public job board, and we will
                  notify you if a suitable artisan joins.
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/jobs/${posted.jobId}`} className="btn-primary">
                  View your job
                </Link>
                <Link href="/browse" className="btn-outline">
                  Browse artisans yourself
                </Link>
              </div>
            </div>
          </div>
        ) : (
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label className="label">Job title</label>
            <input
              className="input"
              placeholder="e.g. Fix leaking kitchen sink"
              value={form.title}
              onChange={(e) => update("title", e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label">Category</label>
            <select className="input" value={form.categoryId} onChange={(e) => update("categoryId", e.target.value)} required>
              <option value="">Select a category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">City</label>
              <select className="input" value={form.city} onChange={(e) => update("city", e.target.value)} required>
                <option value="">Select city</option>
                {CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Budget <span className="text-gray-400">(₦, optional)</span></label>
              <input
                className="input"
                type="number"
                min="0"
                placeholder="e.g. 15000"
                value={form.budget}
                onChange={(e) => update("budget", e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="label">Description</label>
            <textarea
              className="input"
              rows={5}
              placeholder="Give details: what's the problem, where exactly, and when you need it done."
              value={form.description}
              onChange={(e) => update("description", e.target.value)}
              required
              minLength={15}
            />
          </div>
          {/* Asked only of accounts made with a phone number alone: without an
              email, NaijaArtisans cannot tell the customer about quotes or follow
              up, and the job dies silently (Olajide's shoe job, 2026-11-17). */}
          {!user.email && (
            <div>
              <label className="label">Your email</label>
              <input
                className="input"
                type="email"
                placeholder="you@example.com"
                value={form.email || ""}
                onChange={(e) => update("email", e.target.value)}
                required
              />
              <p className="mt-1 text-xs text-gray-500">We email you when artisans send quotes. We never share it.</p>
            </div>
          )}
          <button className="btn-primary w-full" disabled={submitting}>
            {submitting ? "Posting…" : "Post job"}
          </button>
        </form>
        )}
      </div>
    </div>
  );
}

export default function PostJobPage() {
  return (
    <Suspense fallback={<div className="container-page py-12 text-center text-gray-500">Loading…</div>}>
      <PostJobForm />
    </Suspense>
  );
}
