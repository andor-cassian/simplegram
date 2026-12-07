// Единый журнал в формате JSON (CODE-06, OBS-02). Тексты сообщений и тела запросов сюда не передаются (NFR-04).

export function logEvent(level, event, fields = {}) {
  const line = JSON.stringify({ level, event, time: new Date().toISOString(), ...fields });
  if (level === 'error') {
    console.error(line);
    return;
  }
  console.log(line);
}
