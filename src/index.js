'use strict';

const { Database, DOMAINES_OFFICIELS } = require('./models/Database');
const { Journal } = require('./models/Journal');
const { parseBp } = require('./core/bpParser');
const { parseVcard } = require('./core/vcardParser');
const { normalizeText, normalizePhone } = require('./core/normalizer');
const { verifierFichier } = require('./core/validator');
const { importerFichiers } = require('./services/importerService');
const { exporterProspects } = require('./services/exporterService');
const { rechercherProspects } = require('./services/searchService');
const { lancerDoublons } = require('./services/duplicateService');
const { genererStats } = require('./services/statisticService');

module.exports = {
  Database,
  DOMAINES_OFFICIELS,
  Journal,
  parseBp,
  parseVcard,
  normalizeText,
  normalizePhone,
  verifierFichier,
  importerFichiers,
  exporterProspects,
  rechercherProspects,
  lancerDoublons,
  genererStats,
};
