export default function Footer() {
  return (
    <footer className="border-t border-line bg-ground">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>
          <span className="font-semibold text-ink">Nova</span> · Retrieval-augmented Q&amp;A for One Piece, Naruto, and Bleach
        </p>
        <p className="font-mono text-[11px] text-ink-muted/80">
          Next.js · Gemini · AstraDB · Postgres · Python
        </p>
      </div>
    </footer>
  );
}
