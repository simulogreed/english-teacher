export interface HiddenSummaryPart {
  type: "hidden-summary";
  text: string;
}

export interface TextPart {
  type: "text";
  text: string;
}

export interface ToolResultPart {
  type: "tool-result";
  toolCallId: string;
  toolName: string;
  result: unknown;
}

export type MessagePart = TextPart | ToolResultPart | HiddenSummaryPart;

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  parts: MessagePart[];
  createdAt: Date;
}
