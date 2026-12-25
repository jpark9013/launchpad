"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">This page didn&apos;t load</h1>
      <p>Something went wrong on our side. Trying again usually fixes it.</p>
      <button onClick={reset} className="rounded-md border px-4 py-2 font-medium">
        Try again
      </button>
    </main>
  );
}
