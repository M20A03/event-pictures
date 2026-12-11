"use client";

interface QRCodeModalProps {
  open: boolean;
  sessionId: string;
  onClose: () => void;
}

export function QRCodeModal({ open, sessionId, onClose }: QRCodeModalProps) {
  if (!open) return null;
  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?session=${sessionId}`
      : `https://event-pictures.vercel.app/?session=${sessionId}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#123528]/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xs rounded-[22px] border border-[#a67c37]/40 bg-[#fffdf8] p-6 text-center shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="inline-flex rounded-full border border-[#123528]/15 bg-[#eaf3ee] px-3 py-0.5 font-mono text-[0.66rem] font-semibold uppercase tracking-[0.12em] text-[#123528]">
          Scan to Join Session
        </span>
        <h3 className="mt-2 font-serif text-2xl text-[#131614]">
          Code: <span className="font-mono tracking-wider text-[#123528]">{sessionId}</span>
        </h3>
        <div className="mx-auto my-4 flex h-56 w-56 items-center justify-center rounded-2xl border border-[#123528]/12 bg-[#fffdf8] p-2">
          <img
            src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&color=123528&bgcolor=fffdf8&data=${encodeURIComponent(
              shareUrl
            )}`}
            alt={`QR code for session ${sessionId}`}
            className="h-full w-full rounded-xl object-contain"
          />
        </div>
        <p className="mb-4 text-xs text-[#656057]">
          Players scanning this QR code will automatically join your shared leaderboard.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="touch-manipulation w-full rounded-full bg-[#123528] px-4 py-2.5 text-sm font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38]"
        >
          Close
        </button>
      </div>
    </div>
  );
}
