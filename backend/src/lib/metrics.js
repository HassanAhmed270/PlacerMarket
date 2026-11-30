const processStartedAt = new Date().toISOString();
const counters = {
  totalRequests: 0,
  status2xx: 0,
  status3xx: 0,
  status4xx: 0,
  status5xx: 0,
  queueFailures: 0,
};

const WEB_VITAL_BUCKETS = [250, 500, 1000, 2500, 5000, 10000, 60000];
const webVitals = new Map();

function boundedRouteStats(route) {
  if (!webVitals.has(route) && webVitals.size >= 7) return null;
  if (!webVitals.has(route)) webVitals.set(route, new Map());
  return webVitals.get(route);
}

function recordRequestStatus(status) {
  counters.totalRequests += 1;
  if (status >= 200 && status < 300) counters.status2xx += 1;
  else if (status >= 300 && status < 400) counters.status3xx += 1;
  else if (status >= 400 && status < 500) counters.status4xx += 1;
  else if (status >= 500) counters.status5xx += 1;
}

function recordQueueFailure() {
  counters.queueFailures += 1;
}

function snapshotMetrics() {
  return {
    scope: 'this process since start',
    processStartedAt,
    totalRequests: counters.totalRequests,
    statusClasses: {
      '2xx': counters.status2xx,
      '3xx': counters.status3xx,
      '4xx': counters.status4xx,
      '5xx': counters.status5xx,
    },
    queueFailures: counters.queueFailures,
    webVitals: {
      scope: 'this process since start; reset on restart',
      metrics: Object.fromEntries([...webVitals.entries()].map(([route, metrics]) => [
        route,
        Object.fromEntries([...metrics.entries()].map(([metric, value]) => [
          metric,
          {
            count: value.count,
            sum: value.sum,
            buckets: value.buckets,
          },
        ])),
      ])),
    },
  };
}

function recordWebVital(metric, value, route) {
  const routes = boundedRouteStats(route);
  if (!routes) return;
  if (!routes.has(metric)) {
    routes.set(metric, {
      count: 0,
      sum: 0,
      buckets: Object.fromEntries(WEB_VITAL_BUCKETS.map((edge) => [`le_${edge}`, 0])),
    });
  }
  const stats = routes.get(metric);
  stats.count += 1;
  stats.sum += value;
  for (const edge of WEB_VITAL_BUCKETS) {
    if (value <= edge) stats.buckets[`le_${edge}`] += 1;
  }
}

module.exports = { recordRequestStatus, recordQueueFailure, recordWebVital, snapshotMetrics, WEB_VITAL_BUCKETS };
