"use client";

interface HowToPlayModalProps {
  open: boolean;
  onClose: () => void;
}

export function HowToPlayModal({ open, onClose }: HowToPlayModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#123528]/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[22px] border border-[#a67c37]/40 bg-[#fffdf8] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="inline-flex rounded-full border border-[#123528]/15 bg-[#eaf3ee] px-3 py-0.5 font-mono text-[0.66rem] font-semibold uppercase tracking-[0.12em] text-[#123528]">
          Quick Guide
        </span>
        <h3 className="mt-2 font-serif text-2xl text-[#131614]">How to Play Event Pictures</h3>
        <ol className="mt-3 space-y-2.5 pl-5 text-sm text-[#656057]">
          <li>
            <strong className="text-[#131614]">Join or Create a Session:</strong> Share the 6-character
            Session Code or QR code so players compete on the same live player and department leaderboard.
          </li>
          <li>
            <strong className="text-[#131614]">First Tile Is Free:</strong> Pick a department and flip
            your first tile at <strong className="text-[#123528]">0 point deduction</strong>.
          </li>
          <li>
            <strong className="text-[#131614]">One Guess Per Tile:</strong> Each extra tile deducts
            points (`-10` on 4×4, `-8` on 5×5) and unlocks a specialization clue after Tile #2.
          </li>
          <li>
            <strong className="text-[#131614]">Beat the Clock:</strong> The server-side 90s timer
            starts on your first flip. Solve with 30+ seconds left for a{" "}
            <strong className="text-[#123528]">+10 speed bonus</strong>!
          </li>
        </ol>
        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-full bg-[#123528] px-4 py-2.5 text-sm font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38]"
        >
          Got It
        </button>
      </div>
    </div>
  );
}
