import { useEffect, useState } from 'react';
import { Capacitor, CapacitorHttp } from '@capacitor/core';

const weekdayFormatter = new Intl.DateTimeFormat('ar-JO', { weekday: 'long' });
const dateFormatter = new Intl.DateTimeFormat('ar-JO', { day: 'numeric', month: 'long', year: 'numeric' });
const timeFormatter = new Intl.DateTimeFormat('ar-JO', { hour: '2-digit', minute: '2-digit', hour12: true });

type WeatherData = {
  temperature: number;
  feelsLike: number;
  code: number;
};

const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=31.9539&longitude=35.9106&current=temperature_2m,apparent_temperature,weather_code&timezone=Asia%2FAmman';

async function requestWeather(signal: AbortSignal): Promise<WeatherData> {
  let payload: any;
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.get({
      url: WEATHER_URL,
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      connectTimeout: 12000,
      readTimeout: 12000,
      responseType: 'json',
    });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Weather service returned HTTP ${response.status}`);
    }
    payload = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
  } else {
    const response = await fetch(WEATHER_URL, {
      signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Weather service returned HTTP ${response.status}`);
    payload = await response.json();
  }

  const current = payload?.current;
  const temperature = Number(current?.temperature_2m);
  const feelsLike = Number(current?.apparent_temperature);
  const code = Number(current?.weather_code);
  if (!Number.isFinite(temperature) || !Number.isFinite(feelsLike) || !Number.isFinite(code)) {
    throw new Error('Weather response did not contain valid current conditions');
  }
  return {
    temperature: Math.round(temperature),
    feelsLike: Math.round(feelsLike),
    code,
  };
}

const weatherLabels: Record<number, { label: string; icon: string }> = {
  0: { label: 'صحو', icon: '☀️' },
  1: { label: 'غائم جزئياً', icon: '🌤️' },
  2: { label: 'غائم جزئياً', icon: '⛅' },
  3: { label: 'غائم', icon: '☁️' },
  45: { label: 'ضباب', icon: '🌫️' },
  48: { label: 'ضباب كثيف', icon: '🌫️' },
  51: { label: 'رذاذ خفيف', icon: '🌦️' },
  53: { label: 'رذاذ', icon: '🌦️' },
  55: { label: 'رذاذ كثيف', icon: '🌧️' },
  61: { label: 'أمطار خفيفة', icon: '🌦️' },
  63: { label: 'أمطار', icon: '🌧️' },
  65: { label: 'أمطار غزيرة', icon: '🌧️' },
  71: { label: 'ثلوج خفيفة', icon: '🌨️' },
  73: { label: 'تساقط ثلوج', icon: '❄️' },
  75: { label: 'ثلوج كثيفة', icon: '❄️' },
  80: { label: 'زخات مطر', icon: '🌦️' },
  81: { label: 'زخات مطر', icon: '🌧️' },
  82: { label: 'زخات غزيرة', icon: '🌧️' },
  95: { label: 'عواصف رعدية', icon: '⛈️' },
  96: { label: 'عواصف رعدية', icon: '⛈️' },
  99: { label: 'عواصف رعدية قوية', icon: '⛈️' },
};

export default function DayInfoPanel() {
  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherError, setWeatherError] = useState(false);
  const [weatherRetry, setWeatherRetry] = useState(0);

  useEffect(() => {
    // The dashboard clock is displayed to the minute; refresh only at minute boundaries.
    let interval = 0;
    const delay = 60_000 - (Date.now() % 60_000);
    const firstTick = window.setTimeout(() => {
      setNow(new Date());
      interval = window.setInterval(() => setNow(new Date()), 60_000);
    }, delay);
    return () => {
      window.clearTimeout(firstTick);
      if (interval) window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    setWeatherError(false);

    requestWeather(controller.signal)
      .then(result => {
        if (!active) return;
        setWeather(result);
      })
      .catch(() => {
        if (active) setWeatherError(true);
      })
      .finally(() => window.clearTimeout(timeout));

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [weatherRetry]);

  const day = weekdayFormatter.format(now);
  const date = dateFormatter.format(now);
  const time = timeFormatter.format(now);
  const condition = weather ? weatherLabels[weather.code] || { label: 'حالة جوية متغيرة', icon: '🌡️' } : null;

  return (
    <section className="day-info-panel" aria-label="معلومات اليوم والطقس">
      <div className="day-info-block day-clock">
        <span className="day-info-label">الوقت الآن</span>
        <strong dir="ltr">{time}</strong>
        <small>{day}</small>
      </div>
      <div className="day-info-divider" />
      <div className="day-info-block day-date">
        <span className="day-info-label">التاريخ</span>
        <strong>{date}</strong>
        <small>{day}</small>
      </div>
      <div className="day-info-divider" />
      <div className="day-info-block day-weather">
        <span className="day-info-label">حالة الطقس · عمّان</span>
        {weather && condition ? (
          <>
            <strong><span className="weather-icon">{condition.icon}</span>{weather.temperature}°</strong>
            <small>{condition.label} · المحسوسة {weather.feelsLike}°</small>
          </>
        ) : (
          <>
            <strong>{weatherError ? 'غير متاح حالياً' : 'جارٍ تحميل الطقس…'}</strong>
            <small>{weatherError ? 'تعذّر جلب بيانات الطقس' : 'عمّان، الأردن'}</small>
            {weatherError && <button className="weather-retry" type="button" onClick={() => setWeatherRetry(value => value + 1)}>إعادة المحاولة</button>}
          </>
        )}
      </div>
    </section>
  );
}
