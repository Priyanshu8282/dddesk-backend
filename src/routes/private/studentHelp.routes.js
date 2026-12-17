const express = require('express');
const ctrl = require('../../controllers/studentHelp.controller');
const validate = require('../../middlewares/validate.middleware');
const { requireStudent } = require('../../middlewares/access.middleware');
const { studentHelpLimiter } = require('../../middlewares/rateLimit.middleware');
const v = require('../../validations/studentHelp.validation');

const router = express.Router();

// "How do I use DDdesk?" assistant for the student app. Students only — the owner/staff business
// assistant (ai.routes.js) is a different, data-grounded service.
router.use(requireStudent);

router.post('/chat', studentHelpLimiter, validate(v.chat), ctrl.chat);
router.get('/quick-prompts', ctrl.quickPrompts);

module.exports = router;
