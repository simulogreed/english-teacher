import { useEffect, useState } from "react";

interface ToastProps {
  message: string;
  onClose: () => void;
}

export function Toast({ message, onClose }: ToastProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(true);
  }, []);

  const handleClose = () => {
    setVisible(false);
    setTimeout(onClose, 200);
  };

  return (
    <div
      className={`fixed bottom-5 right-5 z-50 transition-all duration-200 ${
        visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2"
      }`}
    >
      <div className="bg-white border border-[#e8e8e8] rounded-xl shadow-lg max-w-sm flex items-start gap-3 px-4 py-3">
        <div className="flex-1">
          <div className="text-[11px] text-[#d32f2f] font-medium mb-1">Error</div>
          <div className="text-[13px] text-[#333] leading-snug">{message}</div>
        </div>
        <button
          onClick={handleClose}
          className="w-5 h-5 flex items-center justify-center text-[#bbb] hover:text-[#555] transition-colors border-none bg-transparent cursor-pointer shrink-0 mt-[2px]"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.8" />
          </svg>
        </button>
      </div>
    </div>
  );
}
