import { cn } from "@/lib/utils";
import { formatSize, type AttachmentData } from "@/lib/attachments/types";

interface AttachmentStackProps {
  attachments: AttachmentData[];
  /** Убрать последнее вложение (превью до отправки); в отправленном сообщении не передаётся. */
  onRemoveLast?: (() => void) | undefined;
  /** Размер карточек: md — над строкой ввода, sm — внутри пузыря сообщения. */
  size?: "md" | "sm";
}

/** Декоративные «линии текста» на карточке документа. */
function CardLines() {
  return (
    <span className="flex flex-col gap-[3px] pt-[3px] w-full">
      <span className="h-[3px] w-full bg-[#ededed] rounded-full" />
      <span className="h-[3px] w-4/5 bg-[#ededed] rounded-full" />
      <span className="h-[3px] w-full bg-[#f2f2f2] rounded-full" />
      <span className="h-[3px] w-3/5 bg-[#f2f2f2] rounded-full" />
      <span className="h-[3px] w-11/12 bg-[#f2f2f2] rounded-full" />
    </span>
  );
}

/**
 * Стопка прикреплённых файлов: две карточки-документа + фиолетовый бейдж
 * «+N» с числом файлов (по макету). Клик по стопке убирает последнее вложение.
 */
export function AttachmentStack({ attachments, onRemoveLast, size = "md" }: AttachmentStackProps) {
  const count = attachments.length;
  if (count === 0) return null;

  const titles = attachments.map((a) => `${a.filename} • ${formatSize(a.size)}`).join("\n");
  const label = `Вложения: ${attachments.map((a) => a.filename).join(", ")}`;
  const cardSize = size === "md" ? "w-[36px] h-[46px]" : "w-[28px] h-[36px]";
  const radius = size === "md" ? "rounded-[7px]" : "rounded-[6px]";

  const cards = (
    <span className="relative flex items-end">
      <span
        className={cn(
          cardSize,
          radius,
          "bg-white border border-[#ececec] shadow-[0_2px_6px_rgba(0,0,0,0.07)]",
          "-rotate-[4deg] p-[6px] flex flex-col",
        )}
      >
        <CardLines />
      </span>
      <span
        className={cn(
          cardSize,
          radius,
          "bg-white border border-[#ececec] shadow-[0_2px_6px_rgba(0,0,0,0.07)]",
          "-ml-[12px] rotate-[2deg] p-[6px] flex flex-col z-[1]",
        )}
      >
        <CardLines />
      </span>
      <span
        className={cn(
          "absolute -right-[7px] top-1/2 -translate-y-1/2 z-[2]",
          "rounded-full bg-[#c4b5fd] border-2 border-white text-[#2f2b3a] font-semibold",
          "flex items-center justify-center",
          size === "md" ? "w-[24px] h-[24px] text-[11px]" : "w-[20px] h-[20px] text-[10px]",
        )}
      >
        +{count}
      </span>
    </span>
  );

  if (onRemoveLast) {
    return (
      <button
        type="button"
        onClick={onRemoveLast}
        title={`${titles}\nУбрать последнее вложение`}
        aria-label={`Убрать последнее вложение из ${count}`}
        className="border-none bg-transparent p-0 cursor-pointer flex items-center"
      >
        {cards}
      </button>
    );
  }

  return (
    <span title={titles} aria-label={label} className="flex items-center">
      {cards}
    </span>
  );
}
