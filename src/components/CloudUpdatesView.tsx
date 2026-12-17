import { useEffect, useState } from 'react';
import { CloudDownload, RefreshCw, Save, Trash2 } from 'lucide-react';
import type {
  CloudStatusResponse,
  MasteringChainSettings,
  TunerSettings,
  VocalPreset,
} from '../types/studio';

interface CloudUpdatesViewProps {
  tuner: TunerSettings;
  mastering: MasteringChainSettings;
  onApplyPreset: (preset: VocalPreset) => void;
}

export function CloudUpdatesView({
  tuner,
  mastering,
  onApplyPreset,
}: CloudUpdatesViewProps) {
  const [cloud, setCloud] = useState<CloudStatusResponse | null>(null);
  const [presets, setPresets] = useState<VocalPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetCategory, setPresetCategory] = useState('Вокал / Студія');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [cloudRes, presetsRes] = await Promise.all([
        fetch('/api/cloud/status'),
        fetch('/api/presets'),
      ]);
      if (cloudRes.ok) {
        setCloud(await cloudRes.json());
      }
      if (presetsRes.ok) {
        setPresets(await presetsRes.json());
      }
    } catch {
      setStatusMessage('Не вдалося зв’язатися з хмарним сервісом.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleChannelChange = async (channel: 'stable' | 'low-latency-beta') => {
    const res = await fetch('/api/cloud/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel }),
    });
    if (res.ok) {
      setCloud(await res.json());
      setStatusMessage(`Канал оновлень змінено на ${channel === 'stable' ? 'Стабільний' : 'Low-Latency Beta'}.`);
    }
  };

  const handleToggleAutoUpdate = async () => {
    if (!cloud) return;
    const res = await fetch('/api/cloud/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoUpdateEnabled: !cloud.autoUpdateEnabled }),
    });
    if (res.ok) {
      setCloud(await res.json());
    }
  };

  const handleInstallUpdate = async () => {
    setInstalling(true);
    try {
      const res = await fetch('/api/cloud/install', { method: 'POST' });
      if (res.ok) {
        const next: CloudStatusResponse = await res.json();
        setCloud(next);
        setStatusMessage(`Оновлення ${next.installedVersion} успішно встановлено та перевірено (SHA-256).`);
      }
    } finally {
      setInstalling(false);
    }
  };

  const handleSavePreset = async () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    const res = await fetch('/api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: trimmed,
        category: presetCategory,
        author: 'Локальна студія REAPER',
        tuner,
        mastering,
      }),
    });
    if (res.ok) {
      const created: VocalPreset = await res.json();
      setPresets((prev) => [created, ...prev]);
      setPresetName('');
      setStatusMessage(`Пресет «${created.name}» синхронізовано з хмарою.`);
    }
  };

  const handleDeletePreset = async (id: string) => {
    const res = await fetch(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setPresets((prev) => prev.filter((p) => p.id !== id));
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Хмарні оновлення DSP та синхронізація пресетів
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Автоматичне отримання оптимізацій низької затримки для VST3 та резервне збереження ваших вокальних ланцюгів.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-white dark:bg-[#111622] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Перевірити зараз
        </button>
      </div>

      {statusMessage && (
        <div className="px-4 py-2.5 text-xs text-cyan-800 dark:text-cyan-200 bg-cyan-50 dark:bg-cyan-500/10 border border-cyan-300 dark:border-cyan-500/30 rounded-md">
          {statusMessage}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
          {loading && !cloud ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-6 bg-slate-200 dark:bg-slate-800 rounded w-1/2" />
              <div className="h-20 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-24 bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ) : cloud ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Поточна версія VST3-модуля</div>
                  <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {cloud.installedVersion}
                  </div>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B0E14] border border-slate-200 dark:border-slate-800 rounded-md">
                  <button
                    type="button"
                    onClick={() => handleChannelChange('stable')}
                    className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                      cloud.channel === 'stable'
                        ? 'bg-white dark:bg-slate-800 text-cyan-700 dark:text-cyan-300 shadow-sm dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Стабільний
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChannelChange('low-latency-beta')}
                    className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                      cloud.channel === 'low-latency-beta'
                        ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 shadow-sm dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Low-Latency Beta
                  </button>
                </div>
              </div>

              <div className="p-4 bg-slate-50 dark:bg-[#0B0E14] border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Доступний реліз {cloud.latestRelease.version}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                      {cloud.latestRelease.date} · {cloud.latestRelease.sizeMb} MB · SHA-256:{' '}
                      {cloud.latestRelease.sha256.slice(0, 12)}
                    </div>
                  </div>

                  {cloud.updateAvailable ? (
                    <button
                      type="button"
                      disabled={installing}
                      onClick={handleInstallUpdate}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950 hover:bg-cyan-500 dark:hover:bg-cyan-400 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <CloudDownload className="w-3.5 h-3.5" />
                      {installing ? 'Встановлення...' : 'Оновити VST3'}
                    </button>
                  ) : (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      ✓ Актуальна версія
                    </span>
                  )}
                </div>

                <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc list-inside">
                  {cloud.latestRelease.highlights.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cloud.autoUpdateEnabled}
                    onChange={handleToggleAutoUpdate}
                    className="accent-cyan-600 dark:accent-cyan-400 w-4 h-4"
                  />
                  Автоматично завантажувати та перевіряти оновлення у фоні
                </label>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  Перевірено: {new Date(cloud.lastCheckedAt).toLocaleTimeString('uk-UA')}
                </span>
              </div>
            </>
          ) : null}
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Хмарна бібліотека пресетів
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Збережіть поточні налаштування пітчу, форманти та мастерингу або завантажте готовий профіль.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              placeholder="Назва пресету (напр. Лід-вокал Приспів)"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              className="flex-1 bg-slate-50 dark:bg-[#0B0E14] border border-slate-300 dark:border-slate-700 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <input
              type="text"
              placeholder="Категорія"
              value={presetCategory}
              onChange={(e) => setPresetCategory(e.target.value)}
              className="w-full sm:w-40 bg-slate-50 dark:bg-[#0B0E14] border border-slate-300 dark:border-slate-700 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              disabled={!presetName.trim()}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950 hover:bg-cyan-500 dark:hover:bg-cyan-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              Зберегти в хмару
            </button>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-[#0B0E14] max-h-80 overflow-y-auto">
            {presets.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Хмарних пресетів ще немає. Збережіть перший пресет вище.
              </div>
            ) : (
              presets.map((preset) => (
                <div
                  key={preset.id}
                  className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-100 dark:hover:bg-slate-900/50"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {preset.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {preset.category} · {preset.author} · Retune{' '}
                      {preset.tuner.retuneSpeedMs} мс · {preset.updatedAt}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onApplyPreset(preset);
                        setStatusMessage(`Застосовано пресет «${preset.name}».`);
                      }}
                      className="px-3 py-1.5 text-xs font-medium rounded bg-slate-200 dark:bg-slate-800 hover:bg-cyan-600 dark:hover:bg-cyan-500 hover:text-white dark:hover:text-slate-950 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      Завантажити
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(preset.id)}
                      title="Видалити пресет"
                      className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-rose-500 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
