export interface CurrentWeather {
  tempC: number;
  description: string;
  humidity: number;
}

export interface WeatherProvider {
  current(location: string, signal?: AbortSignal): Promise<CurrentWeather>;
}
