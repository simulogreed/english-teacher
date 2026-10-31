export interface OpenRouterModel {
  id: string;
  name: string;
  context_length: number;
  supported_parameters: string[];
  pricing: {
    prompt: string;
    completion: string;
  };
}

export interface OpenRouterModelsResponse {
  data: OpenRouterModel[];
}
