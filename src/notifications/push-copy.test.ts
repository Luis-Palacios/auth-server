import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	careLogConversationPushCopy,
	careLogSharedPushCopy,
	pushCopyFor,
	reportConversationPushCopy,
	reportReminderPushCopy,
	reportSubmittedPushCopy,
} from './push-copy.js';
import type {
	CareLogConversationData,
	CareLogSharedData,
	ReportConversationData,
	ReportReminderData,
	ReportSubmittedData,
} from './templates.js';

// 2026-10-08 is a Thursday, 2026-11-22 a Sunday.
const conversation: ReportConversationData = {
	actorName: 'Roberto Aguilar',
	groupName: 'Jóvenes Bello Horizonte',
	meetingDate: '2026-10-08',
	reason: 'participant',
	topic: 'person',
	startedBy: 'leaders',
};

describe('conversation push copy', () => {
	it('new, person row', () => {
		assert.deepEqual(reportConversationPushCopy('new', conversation, 'en'), {
			title: 'Roberto Aguilar started a conversation about someone',
			body: 'Jóvenes Bello Horizonte · report for Thu, Oct 8',
		});
		assert.deepEqual(reportConversationPushCopy('new', conversation, 'es'), {
			title: 'Roberto Aguilar inició una conversación sobre una persona',
			body: 'Jóvenes Bello Horizonte · reporte del jue 8 oct',
		});
	});

	const sectionCases = [
		['prayer', 'prayer requests', 'las peticiones de oración'],
		['praise', 'praise reports', 'los motivos de alabanza'],
		['followUp', 'items for the elders to follow up', 'los puntos para seguimiento de los ancianos'],
	] as const;
	for (const [topic, en, es] of sectionCases) {
		it(`new, ${topic} section`, () => {
			const data = { ...conversation, topic };
			assert.equal(reportConversationPushCopy('new', data, 'en').title, `Roberto Aguilar commented on the ${en}`);
			assert.equal(reportConversationPushCopy('new', data, 'es').title, `Roberto Aguilar comentó en ${es}`);
			assert.equal(
				reportConversationPushCopy('new', data, 'en').body,
				'Jóvenes Bello Horizonte · report for Thu, Oct 8',
			);
		});
	}

	it('reply, whatever the topic', () => {
		for (const topic of ['person', 'prayer', 'praise', 'followUp'] as const) {
			const data = { ...conversation, topic };
			assert.deepEqual(reportConversationPushCopy('reply', data, 'en'), {
				title: 'Roberto Aguilar replied in a conversation',
				body: 'Jóvenes Bello Horizonte · report for Thu, Oct 8',
			});
			assert.deepEqual(reportConversationPushCopy('reply', data, 'es'), {
				title: 'Roberto Aguilar respondió en una conversación',
				body: 'Jóvenes Bello Horizonte · reporte del jue 8 oct',
			});
		}
	});
});

const submittedCommon = {
	submitterName: 'Ana Pérez',
	groupName: 'Jóvenes Bello Horizonte',
	meetingDate: '2026-10-08',
	reason: 'watcher',
} as const;

describe('report.submitted push copy', () => {
	it('held', () => {
		const data: ReportSubmittedData = { ...submittedCommon, held: true, attendedCount: 9, peopleCount: 12 };
		assert.deepEqual(reportSubmittedPushCopy(data, 'en'), {
			title: 'Jóvenes Bello Horizonte submitted its report',
			body: 'Thu, Oct 8 · 9 of 12 attended · by Ana Pérez',
		});
		assert.deepEqual(reportSubmittedPushCopy(data, 'es'), {
			title: 'Jóvenes Bello Horizonte envió su reporte',
			body: 'jue 8 oct · Asistieron 9 de 12 · por Ana Pérez',
		});
	});

	it("didn't meet", () => {
		const data: ReportSubmittedData = { ...submittedCommon, held: false };
		assert.deepEqual(reportSubmittedPushCopy(data, 'en'), {
			title: 'Jóvenes Bello Horizonte didn’t meet',
			body: 'Thu, Oct 8 · reported by Ana Pérez',
		});
		assert.deepEqual(reportSubmittedPushCopy(data, 'es'), {
			title: 'Jóvenes Bello Horizonte no se reunió',
			body: 'jue 8 oct · reportado por Ana Pérez',
		});
	});
});

describe('report.reminder push copy', () => {
	const weekStart = '2026-11-22';
	const base = { recipientName: 'Ana Pérez', weekStart };

	it('one group', () => {
		const data: ReportReminderData = { ...base, groups: [{ name: 'Bello Horizonte', hasDraft: false }] };
		assert.deepEqual(reportReminderPushCopy(data, 'en'), {
			title: 'Time to submit the Bello Horizonte report',
			body: 'Week of Nov 22',
		});
		assert.deepEqual(reportReminderPushCopy(data, 'es'), {
			title: 'Es momento de enviar el reporte de Bello Horizonte',
			body: 'Semana del 22 nov',
		});
	});

	it('one group, draft', () => {
		const data: ReportReminderData = { ...base, groups: [{ name: 'Bello Horizonte', hasDraft: true }] };
		assert.deepEqual(reportReminderPushCopy(data, 'en'), {
			title: 'Your Bello Horizonte report is still a draft',
			body: 'Week of Nov 22',
		});
		assert.deepEqual(reportReminderPushCopy(data, 'es'), {
			title: 'El reporte de Bello Horizonte sigue en borrador',
			body: 'Semana del 22 nov',
		});
	});

	it('several groups, drafts or not', () => {
		const data: ReportReminderData = {
			...base,
			groups: [
				{ name: 'Bello Horizonte', hasDraft: true },
				{ name: 'Altamira', hasDraft: false },
				{ name: 'Monseñor Lezcano', hasDraft: false },
			],
		};
		assert.deepEqual(reportReminderPushCopy(data, 'en'), {
			title: 'Time to submit 3 small group reports',
			body: 'Week of Nov 22',
		});
		assert.deepEqual(reportReminderPushCopy(data, 'es'), {
			title: 'Es momento de enviar 3 reportes de grupos pequeños',
			body: 'Semana del 22 nov',
		});
	});
});

describe('care-log.shared push copy', () => {
	// 2026-12-04 is a Friday.
	const base = {
		actorName: 'Roberto Aguilar',
		occurredOn: '2026-12-04',
		reason: 'elder',
	} as const;

	const kinds = [
		['call', 'Call', 'Llamada'],
		['message', 'Messages', 'Mensajes'],
		['meeting', 'Meeting', 'Reunión'],
		['visit', 'Visit', 'Visita'],
		['heard', 'Someone told us', 'Nos contaron'],
		['note', 'Note', 'Nota'],
	] as const;

	for (const [kind, enLabel, esLabel] of kinds) {
		it(`${kind}, en and es`, () => {
			const data: CareLogSharedData = { ...base, kind };
			assert.deepEqual(careLogSharedPushCopy(data, 'en'), {
				title: 'Roberto Aguilar shared with the elders',
				body: `${enLabel} · Fri, Dec 4`,
			});
			assert.deepEqual(careLogSharedPushCopy(data, 'es'), {
				title: 'Roberto Aguilar compartió con los ancianos',
				body: `${esLabel} · vie 4 dic`,
			});
			assert.deepEqual(pushCopyFor('care-log.shared', data, 'en'), careLogSharedPushCopy(data, 'en'));
			assert.deepEqual(pushCopyFor('care-log.shared', data, 'es'), careLogSharedPushCopy(data, 'es'));
		});
	}
});

describe('care-log-conversation push copy', () => {
	const data: CareLogConversationData = {
		actorName: 'Roberto Aguilar',
		kind: 'heard',
		occurredOn: '2026-12-04',
		reason: 'commented',
		startedBy: 'leaders',
	};

	it('new, en and es', () => {
		assert.deepEqual(careLogConversationPushCopy('new', data, 'en'), {
			title: 'Roberto Aguilar started a conversation on a care log entry',
			body: 'Someone told us · Fri, Dec 4',
		});
		assert.deepEqual(careLogConversationPushCopy('new', data, 'es'), {
			title: 'Roberto Aguilar inició una conversación en un registro de cuidado',
			body: 'Nos contaron · vie 4 dic',
		});
		assert.deepEqual(
			pushCopyFor('care-log-conversation.new', data, 'en'),
			careLogConversationPushCopy('new', data, 'en'),
		);
	});

	it('reply, en and es', () => {
		assert.deepEqual(careLogConversationPushCopy('reply', data, 'en'), {
			title: 'Roberto Aguilar replied on a care log entry',
			body: 'Someone told us · Fri, Dec 4',
		});
		assert.deepEqual(careLogConversationPushCopy('reply', data, 'es'), {
			title: 'Roberto Aguilar respondió en un registro de cuidado',
			body: 'Nos contaron · vie 4 dic',
		});
		assert.deepEqual(
			pushCopyFor('care-log-conversation.reply', data, 'es'),
			careLogConversationPushCopy('reply', data, 'es'),
		);
	});
});
