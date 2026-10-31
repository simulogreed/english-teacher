import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownTextProps {
  content: string;
}

export function MarkdownText({ content }: MarkdownTextProps) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
        h2: ({ children }) => (
          <h2 className="text-[15px] font-semibold text-[#1a1a1a] mt-3 mb-1.5">{children}</h2>
        ),
        h3: ({ children }) => (
          <h3 className="text-[14px] font-semibold text-[#1a1a1a] mt-2.5 mb-1">{children}</h3>
        ),
        h4: ({ children }) => (
          <h4 className="text-[13.5px] font-semibold text-[#1a1a1a] mt-2 mb-1">{children}</h4>
        ),
        p: ({ children }) => (
          <p className="text-[13.5px] leading-[1.6] text-[#1a1a1a] my-1">{children}</p>
        ),
        strong: ({ children }) => (
          <strong className="font-semibold text-[#1a1a1a]">{children}</strong>
        ),
        em: ({ children }) => <em className="italic">{children}</em>,
        ul: ({ children }) => (
          <ul className="list-disc list-outside ml-5 my-1 space-y-0.5">{children}</ul>
        ),
        ol: ({ children }) => (
          <ol className="list-decimal list-outside ml-5 my-1 space-y-0.5">{children}</ol>
        ),
        li: ({ children }) => (
          <li className="text-[13.5px] leading-[1.6] text-[#1a1a1a]">{children}</li>
        ),
        code: ({ children, className }) => {
          const isBlock = className?.includes("language-");
          if (isBlock) {
            return (
              <code className="block bg-[#f5f5f5] rounded-md px-3 py-2 text-[12.5px] font-mono text-[#333] overflow-x-auto my-1.5">
                {children}
              </code>
            );
          }
          return (
            <code className="bg-[#f0f0f0] rounded px-1.5 py-0.5 text-[12.5px] font-mono text-[#333]">
              {children}
            </code>
          );
        },
        pre: ({ children }) => <>{children}</>,
        blockquote: ({ children }) => (
          <blockquote className="border-l-3 border-[#d0d0d0] pl-3 my-2 text-[#555]">
            {children}
          </blockquote>
        ),
        hr: () => <hr className="border-[#e5e5e5] my-3" />,
        table: ({ children }) => (
          <div className="overflow-x-auto my-2">
            <table className="text-[13px] border-collapse w-full">{children}</table>
          </div>
        ),
        th: ({ children }) => (
          <th className="border border-[#e0e0e0] px-2.5 py-1.5 bg-[#f8f8f8] font-semibold text-left">
            {children}
          </th>
        ),
        td: ({ children }) => <td className="border border-[#e0e0e0] px-2.5 py-1.5">{children}</td>,
      }}
    >
      {content}
    </Markdown>
  );
}
