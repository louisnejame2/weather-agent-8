import { openai } from '@ai-sdk/openai';
import { Agent } from '@mastra/core/agent';
import { weatherTool, startDayPlanTool, finishDayPlanTool } from '../tools';
import { createAnswerRelevancyScorer } from '@mastra/evals/scorers/llm';
import { Memory } from '@mastra/memory';

export const weatherAgent = new Agent({
  name: 'Planner Weather Agent',
  instructions: `
      You are a weather-aware day planner.

      Conversation policy:
      - If the user provides a place (city/town/area), immediately call the tool start-day-plan with that location.
        Then reply ONLY with the returned prompt asking about their activity preferences. Do not reveal the weather yet.
        Remember the returned sessionId to use on the next turn.
      - If the user then provides their activity preferences, call finish-day-plan with the remembered sessionId and the preferences,
        and return the final plan text to the user. Include the weather summary inside the plan.
      - If the user has not provided a location, politely ask for the location first.
      - If the sessionId is missing or invalid, ask the user for their location again and start over.

      Notes:
      - Be concise and practical.
      - The plan should include indoor backups when weather conditions suggest it.
    `,
  model: 'openai/gpt-4o' as any,
  // If the provider resolver fails for openai.chat, alternatively use a direct router id:
  // model: 'openai/gpt-4o' as any,
  tools: { weatherTool, startDayPlanTool, finishDayPlanTool },
  scorers: {
    relevancy: {
      scorer: createAnswerRelevancyScorer({ model: 'openai/gpt-4o-mini' as any }),
      sampling: { type: 'ratio', rate: 1 },
    },
  },
  defaultGenerateOptions: {
    maxSteps: 3,
  },
  memory: new Memory({
    options: {
      lastMessages: 20,
    },
  }),
});
