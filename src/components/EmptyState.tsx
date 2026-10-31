interface EmptyStateProps {
  /** Клик по подсказке — заполняет ею поле ввода. */
  onSuggestionSelect: (suggestion: string) => void;
}

export function EmptyState({ onSuggestionSelect }: EmptyStateProps) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center">
      <div className="max-w-3xl mx-auto w-full px-4 flex flex-col items-center text-center">
        <div className="w-16 h-16 mb-6 rounded-2xl bg-gradient-to-br from-[#a8c4f5] via-[#8baee8] to-[#c4a8f5] flex items-center justify-center">
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            stroke="white"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M12 3c.5 0 1 .1 1.5.3L18 6l1.5 4.5L18 15l-4.5 2.7c-.5.2-1 .3-1.5.3s-1-.1-1.5-.3L6 15l-1.5-4.5L6 6l4.5-2.7c.5-.2 1-.3 1.5-.3z" />
            <circle cx="12" cy="10.5" r="2" />
          </svg>
        </div>
        <h1 className="text-2xl font-semibold text-[#1a1a1a] mb-2">English Teacher</h1>
        <p className="text-[#6b6b67] mb-8">
          Ask me anything about English grammar, vocabulary, or practice your writing skills
        </p>
        <div className="flex flex-wrap gap-2 justify-center">
          {[
            "Explain Present Perfect tense",
            "Check my grammar: 'I have went to the shop'",
            "Practice past tense verbs",
            "Help with essay writing",
            "Составь план обучения",
          ].map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onSuggestionSelect(suggestion)}
              className="px-4 py-2 bg-[#f5f5f5] hover:bg-[#ebebeb] rounded-lg text-sm text-[#6b6b67] transition-colors border border-[#ebebeb]"
            >
              {suggestion}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
