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

// the student's own saved chats (nobody else's, and never an owner's)
router.get('/conversations', validate(v.listConversations), ctrl.listConversations);
router.post('/conversations', validate(v.createConversation), ctrl.createConversation);
router.get('/conversations/:id', validate(v.conversationParams), ctrl.getConversation);
router.patch('/conversations/:id', validate(v.renameConversation), ctrl.renameConversation);
router.delete('/conversations/:id', validate(v.conversationParams), ctrl.deleteConversation);

module.exports = router;
