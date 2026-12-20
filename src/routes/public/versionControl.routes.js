const express = require('express');
const catchAsync = require('../../utils/catchAsync');
const settings = require('../../services/platformSettings.service');
const { compareVersions } = require('../../utils/versionCompare');

const router = express.Router();

// GET /v1/public/version-control?platform=android|ios|web&version=1.1&build=2
// Public (no login required) so web and mobile clients can check for updates at startup.
router.get('/', catchAsync(async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  const vc = await settings.publicVersionControl();
  const platform = String(req.query.platform || '').trim().toLowerCase();
  const version = String(req.query.version || '').trim();
  const build = req.query.build !== undefined ? Number(req.query.build) : null;

  let evaluation = null;
  if (platform === 'web' && version) {
    const w = vc.web;
    const belowMin = w.enabled && compareVersions(version, w.minVersion) < 0;
    const belowLatest = w.enabled && compareVersions(version, w.latestVersion) < 0;
    evaluation = {
      platform: 'web',
      enabled: !!w.enabled,
      currentVersion: version,
      latestVersion: w.latestVersion,
      minVersion: w.minVersion,
      updateAvailable: belowLatest || belowMin,
      forceUpdate: belowMin || (belowLatest && !!w.forceUpdate),
      message: w.message,
    };
  } else if ((platform === 'android' || platform === 'ios') && version) {
    const cfg = vc.app[platform];
    const enabled = !!vc.app.enabled;
    const belowMinVer = enabled && compareVersions(version, cfg.minVersion) < 0;
    const belowLatestVer = enabled && compareVersions(version, cfg.latestVersion) < 0;
    const belowMinBuild = enabled && Number.isFinite(build) && build > 0 && build < cfg.minBuild;
    const belowLatestBuild = enabled && Number.isFinite(build) && build > 0 && build < cfg.latestBuild;
    const belowMin = belowMinVer || belowMinBuild;
    const belowLatest = belowLatestVer || belowLatestBuild;
    evaluation = {
      platform,
      enabled,
      currentVersion: version,
      currentBuild: Number.isFinite(build) ? build : null,
      latestVersion: cfg.latestVersion,
      minVersion: cfg.minVersion,
      latestBuild: cfg.latestBuild,
      minBuild: cfg.minBuild,
      updateAvailable: belowLatest || belowMin,
      forceUpdate: belowMin || (belowLatest && !!cfg.forceUpdate),
      storeUrl: cfg.storeUrl || null,
      message: cfg.message,
    };
  }

  res.json({ success: true, data: { ...vc, evaluation } });
}));

module.exports = router;
