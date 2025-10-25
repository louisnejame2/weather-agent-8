import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { openai } from '@ai-sdk/openai';
import { Agent } from '@mastra/core/agent';
import { Memory } from '@mastra/memory';

interface GeocodingResponse {
  results: {
    latitude: number;
    longitude: number;
    name: string;
  }[];
}
interface WeatherResponse {
  current: {
    time: string;
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    wind_speed_10m: number;
    wind_gusts_10m: number;
    weather_code: number;
  };
}

export const weatherTool = createTool({
  id: 'get-weather',
  description: 'Get current weather for a location',
  inputSchema: z.object({
    location: z.string().describe('City name'),
  }),
  outputSchema: z.object({
    temperature: z.number(),
    feelsLike: z.number(),
    humidity: z.number(),
    windSpeed: z.number(),
    windGust: z.number(),
    conditions: z.string(),
    location: z.string(),
  }),
  execute: async ({ context }) => {
    return await getWeather(context.location);
  },
});

const getWeather = async (location: string) => {
  const geocodingUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1`;
  const geocodingResponse = await fetch(geocodingUrl);
  const geocodingData = (await geocodingResponse.json()) as GeocodingResponse;

  if (!geocodingData.results?.[0]) {
    throw new Error(`Location '${location}' not found`);
  }

  const { latitude, longitude, name } = geocodingData.results[0];

  const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,weather_code`;

  const response = await fetch(weatherUrl);
  const data = (await response.json()) as WeatherResponse;

  return {
    temperature: data.current.temperature_2m,
    feelsLike: data.current.apparent_temperature,
    humidity: data.current.relative_humidity_2m,
    windSpeed: data.current.wind_speed_10m,
    windGust: data.current.wind_gusts_10m,
    conditions: getWeatherCondition(data.current.weather_code),
    location: name,
  };
};

function getWeatherCondition(code: number): string {
  const conditions: Record<number, string> = {
    0: 'Clear sky',
    1: 'Mainly clear',
    2: 'Partly cloudy',
    3: 'Overcast',
    45: 'Foggy',
    48: 'Depositing rime fog',
    51: 'Light drizzle',
    53: 'Moderate drizzle',
    55: 'Dense drizzle',
    56: 'Light freezing drizzle',
    57: 'Dense freezing drizzle',
    61: 'Slight rain',
    63: 'Moderate rain',
    65: 'Heavy rain',
    66: 'Light freezing rain',
    67: 'Heavy freezing rain',
    71: 'Slight snow fall',
    73: 'Moderate snow fall',
    75: 'Heavy snow fall',
    77: 'Snow grains',
    80: 'Slight rain showers',
    81: 'Moderate rain showers',
    82: 'Violent rain showers',
    85: 'Slight snow showers',
    86: 'Heavy snow showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm with slight hail',
    99: 'Thunderstorm with heavy hail',
  };
  return conditions[code] || 'Unknown';
}

// In-memory session store for pre-fetched weather per session id.
type CurrentWeather = {
  temperature: number;
  feelsLike: number;
  humidity: number;
  windSpeed: number;
  windGust: number;
  conditions: string;
  location: string;
};

const sessionStore = new Map<string, CurrentWeather>();

// Lightweight planning agent to combine weather and user preferences into a plan.
const plannerAgent = new Agent({
  name: 'Planner Agent',
  model: 'openai/gpt-4o' as any,
  instructions: `
        You are a helpful local activities planner. Given the current weather and a user's activity preferences,
        produce a concise, practical plan for today. Always:
        - Start with a brief weather summary (temperature, feels like, conditions, wind info)
        - Then suggest 3-5 specific activities tailored to the preferences and weather
        - Include indoor backups if precipitation or wind make outdoor options risky
        - Use clear bullet points and specific timing suggestions
      `,
  memory: new Memory({ options: { lastMessages: 8 } }),
});

export const startDayPlanTool = createTool({
  id: 'start-day-plan',
  description: 'Prefetch weather for a location and prompt user for activity preferences',
  inputSchema: z.object({
    location: z.string().describe('City name'),
  }),
  outputSchema: z.object({
    sessionId: z.string(),
    prompt: z.string(),
  }),
  execute: async ({ context }) => {
    const weather = await getWeather(context.location);
    const sessionId = globalThis.crypto?.randomUUID?.() ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStore.set(sessionId, weather);
    return {
      sessionId,
      prompt: `Great — planning for ${weather.location}. What kinds of activities do you like for today? (e.g., hiking, museums, cafes, live music)`
    };
  },
});

export const finishDayPlanTool = createTool({
  id: 'finish-day-plan',
  description: 'Combine stored weather with user preferences to produce a day plan',
  inputSchema: z.object({
    sessionId: z.string(),
    preferences: z.string().describe('User activity preferences'),
  }),
  outputSchema: z.object({
    plan: z.string(),
    location: z.string(),
  }),
  execute: async ({ context }) => {
    const weather = sessionStore.get(context.sessionId);
    if (!weather) {
      throw new Error('Invalid or expired sessionId. Please restart planning.');
    }

    const prompt = `Weather for ${weather.location} (now):\n` +
      `- Conditions: ${weather.conditions}\n` +
      `- Temperature: ${weather.temperature}°C (feels like ${weather.feelsLike}°C)\n` +
      `- Humidity: ${weather.humidity}%\n` +
      `- Wind: ${weather.windSpeed} km/h (gusts ${weather.windGust} km/h)\n\n` +
      `User preferences: ${context.preferences}\n\n` +
      `Create a practical plan for today that follows the instructions.`;

    const stream = await plannerAgent.stream([{ role: 'user', content: prompt }]);
    let plan = '';
    for await (const chunk of stream.textStream) {
      process.stdout.write(chunk);
      plan += chunk;
    }

    // Clean up session after use
    sessionStore.delete(context.sessionId);

    return { plan, location: weather.location };
  },
});

export type { CurrentWeather };
export { sessionStore };
