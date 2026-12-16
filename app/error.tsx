"use client";
export default function Error({ reset }: { reset: () => void }) {
  return (
    <main className="oops">
      <h1>This page stopped working.</h1>
      <p>Your saved checks are safe. If a check was running, make sure OBS isn’t still recording.</p>
      <button className="b" onClick={reset}>
        Reload the page
      </button>
    </main>
  );
}
