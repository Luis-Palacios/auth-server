import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { render } from 'react-email';
import type { Locale } from '../emails/locale.js';
import { EmailChurchProvider } from '../emails/shared/layout.js';
import { findNotificationTemplate } from './templates.js';

const url = 'https://staff.example.com/groups/reports/812';

function validate(template: string, data: unknown, path: string) {
	const entry = findNotificationTemplate(template);
	assert.ok(entry, `template ${template} is registered`);
	return entry.validate(data, path);
}

async function renderText(template: string, data: unknown, path: string, locale: Locale, targetUrl = url) {
	const validated = validate(template, data, path);
	assert.ok(validated, 'data and path are valid');
	const { subject, react } = validated.render({ url: targetUrl, locale });
	return { subject, text: await render(react, { plainText: true }) };
}

const common = {
	submitterName: 'Roberto Aguilar',
	groupName: 'Jóvenes Bello Horizonte',
	meetingDate: '2026-10-08',
	reason: 'watcher',
};
const held = { ...common, held: true, attendedCount: 9, peopleCount: 12 };
const notHeld = { ...common, held: false };
const reportPath = '/groups/reports/812';

describe('report.submitted data', () => {
	it('accepts a held meeting with both counts', () => {
		assert.deepEqual(validate('report.submitted', held, reportPath)?.data, held);
	});

	it('accepts a no meeting without counts', () => {
		assert.deepEqual(validate('report.submitted', notHeld, reportPath)?.data, notHeld);
	});

	it('accepts zero attendance', () => {
		assert.ok(validate('report.submitted', { ...held, attendedCount: 0, peopleCount: 0 }, reportPath));
	});

	const invalid: Record<string, unknown> = {
		'held without counts': { ...common, held: true },
		'held without peopleCount': { ...common, held: true, attendedCount: 3 },
		'held without attendedCount': { ...common, held: true, peopleCount: 3 },
		'not held with counts': { ...notHeld, attendedCount: 3, peopleCount: 5 },
		'not held with one count': { ...notHeld, peopleCount: 5 },
		'no held': common,
		'held as a string': { ...held, held: 'true' },
		'attended over people': { ...held, attendedCount: 13 },
		'negative count': { ...held, attendedCount: -1 },
		'fractional count': { ...held, peopleCount: 12.5 },
		'count as a string': { ...held, peopleCount: '12' },
		'other reason': { ...held, reason: 'leader' },
		'no reason': { ...common, reason: undefined, held: false },
		'meetingDate not ISO': { ...held, meetingDate: '10/08/2026' },
		'meetingDate with time': { ...held, meetingDate: '2026-10-08T00:00:00Z' },
		'blank submitterName': { ...held, submitterName: '  ' },
		'missing groupName': { ...held, groupName: undefined },
		'extra key (free text)': { ...held, observations: 'Prayed for Ana' },
		'not an object': 'held',
	};
	for (const [name, data] of Object.entries(invalid)) {
		it(`rejects ${name}`, () => {
			assert.equal(validate('report.submitted', data, reportPath), null);
		});
	}
});

describe('report.submitted path', () => {
	it('accepts /groups/reports/{id}', () => {
		assert.ok(validate('report.submitted', held, '/groups/reports/1'));
		assert.ok(validate('report.submitted', held, '/groups/reports/9876543'));
	});

	const wrong = [
		'/groups/reports/812/',
		'/groups/reports/812?person=1207',
		'/groups/reports/812?section=prayer',
		'/groups/reports/812?',
		'/groups/reports/812#x',
		'/groups/reports/0',
		'/groups/reports/012',
		'/groups/reports/',
		'/groups/reports/abc',
		'/groups/reports/812/edit',
		'/groups/report/812',
		'groups/reports/812',
		'//evil.example/groups/reports/812',
		'https://evil.example/groups/reports/812',
		'/groups/reports/812\n',
		'',
	];
	for (const path of wrong) {
		it(`rejects ${JSON.stringify(path)}`, () => {
			assert.equal(validate('report.submitted', held, path), null);
		});
	}

	it('stays off the conversation templates', () => {
		const conversation = {
			actorName: 'Roberto Aguilar',
			groupName: 'Jóvenes Bello Horizonte',
			meetingDate: '2026-10-08',
			reason: 'leader',
			topic: 'person',
			startedBy: 'elders',
		};
		assert.equal(validate('report-conversation.new', conversation, reportPath), null);
		assert.ok(validate('report-conversation.new', conversation, '/groups/reports/812?person=1207'));
		assert.ok(validate('report-conversation.reply', conversation, '/groups/reports/812?guest=3'));
		assert.ok(validate('report-conversation.reply', conversation, '/groups/reports/812?section=followUp'));
	});
});

describe('report.submitted rendering', () => {
	it('held, English', async () => {
		const { subject, text } = await renderText('report.submitted', held, reportPath, 'en');
		assert.equal(subject, 'Jóvenes Bello Horizonte submitted its report for Thursday, October 8');
		assert.match(text, /Roberto Aguilar submitted the report\. 9 of 12 attended\./);
		assert.match(text, /Open report/);
		assert.match(
			text,
			/You’re getting this because you watch this group\. You can unwatch it, or turn off submitted report emails, in My profile\./,
		);
		assert.ok(text.includes(url));
	});

	it('held, Spanish', async () => {
		const { subject, text } = await renderText('report.submitted', held, reportPath, 'es');
		assert.equal(subject, 'Jóvenes Bello Horizonte envió su reporte del jueves 8 de octubre');
		assert.match(text, /Roberto Aguilar envió el reporte\. Asistieron 9 de 12\./);
		assert.match(text, /Abrir reporte/);
		assert.match(
			text,
			/Recibes este correo porque sigues este grupo\. Puedes dejar de seguirlo, o desactivar los correos de reportes enviados, en Mi perfil\./,
		);
		assert.ok(text.includes(url));
	});

	it('not held, English', async () => {
		const { subject, text } = await renderText('report.submitted', notHeld, reportPath, 'en');
		assert.equal(subject, 'Jóvenes Bello Horizonte didn’t meet on Thursday, October 8');
		assert.match(text, /Roberto Aguilar reported that the group didn’t meet\./);
		assert.doesNotMatch(text, /attended/);
	});

	it('not held, Spanish', async () => {
		const { subject, text } = await renderText('report.submitted', notHeld, reportPath, 'es');
		assert.equal(subject, 'Jóvenes Bello Horizonte no se reunió el jueves 8 de octubre');
		assert.match(text, /Roberto Aguilar reportó que el grupo no se reunió\./);
		assert.doesNotMatch(text, /Asistieron/);
	});

	it('keeps the meeting day whatever the server time zone', async () => {
		const { subject } = await renderText('report.submitted', { ...held, meetingDate: '2026-01-01' }, reportPath, 'en');
		assert.match(subject, /Thursday, January 1$/);
	});
});

const reminderGroupsOne = [{ name: 'Jóvenes Bello Horizonte', hasDraft: false }];
const reminderGroupsDraft = [{ name: 'Jóvenes Bello Horizonte', hasDraft: true }];
const reminderGroupsMulti = [
	{ name: 'Jóvenes Bello Horizonte', hasDraft: true },
	{ name: 'Matrimonios Villa Fontana', hasDraft: false },
];
const reminder = { recipientName: 'Roberto Aguilar', groups: reminderGroupsOne, weekStart: '2026-11-22' };
const reminderList = '/groups/reports';
const reminderNew = '/groups/reports/new?groupId=12';
const reminderEdit = '/groups/reports/812/edit';

describe('report.reminder data', () => {
	it('accepts a single group without a draft', () => {
		assert.deepEqual(validate('report.reminder', reminder, reminderNew)?.data, reminder);
	});

	it('accepts a single group with a draft', () => {
		assert.ok(validate('report.reminder', { ...reminder, groups: reminderGroupsDraft }, reminderEdit));
	});

	it('accepts several groups, mixed drafts', () => {
		assert.ok(validate('report.reminder', { ...reminder, groups: reminderGroupsMulti }, reminderList));
	});

	const invalid: Record<string, unknown> = {
		'no groups': { ...reminder, groups: [] },
		'51 groups': { ...reminder, groups: Array.from({ length: 51 }, (_, i) => ({ name: `G${i}`, hasDraft: false })) },
		'group without hasDraft': { ...reminder, groups: [{ name: 'Grupo' }] },
		'hasDraft as a string': { ...reminder, groups: [{ name: 'Grupo', hasDraft: 'true' }] },
		'blank group name': { ...reminder, groups: [{ name: '  ', hasDraft: false }] },
		'extra key on a group': { ...reminder, groups: [{ name: 'Grupo', hasDraft: false, id: 3 }] },
		'blank recipientName': { ...reminder, recipientName: ' ' },
		'missing recipientName': { ...reminder, recipientName: undefined },
		'weekStart not ISO': { ...reminder, weekStart: '11/22/2026' },
		'weekStart with time': { ...reminder, weekStart: '2026-11-22T00:00:00Z' },
		'missing weekStart': { ...reminder, weekStart: undefined },
		'extra key (free text)': { ...reminder, observations: 'Prayed for Ana' },
		'not an object': 'reminder',
	};
	for (const [name, data] of Object.entries(invalid)) {
		it(`rejects ${name}`, () => {
			assert.equal(validate('report.reminder', data, reminderList), null);
		});
	}
});

describe('report.reminder path', () => {
	for (const path of [reminderList, reminderNew, reminderEdit, '/groups/reports/new?groupId=1']) {
		it(`accepts ${path}`, () => {
			assert.ok(validate('report.reminder', reminder, path));
		});
	}

	const wrong = [
		'/groups/reports/',
		'/groups/reports?x=1',
		'/groups/reports/new',
		'/groups/reports/new?groupId=',
		'/groups/reports/new?groupId=0',
		'/groups/reports/new?groupId=012',
		'/groups/reports/new?groupId=12&x=1',
		'/groups/reports/new?groupId=abc',
		'/groups/reports/812',
		'/groups/reports/812/edit/',
		'/groups/reports/0/edit',
		'/groups/reports/012/edit',
		'/groups/reports/812/edit?x=1',
		'/groups/reports\n',
		'groups/reports',
		'//evil.example/groups/reports',
		'https://evil.example/groups/reports',
		'',
	];
	for (const path of wrong) {
		it(`rejects ${JSON.stringify(path)}`, () => {
			assert.equal(validate('report.reminder', reminder, path), null);
		});
	}
});

describe('report.reminder rendering', () => {
	it('single group, no draft, English', async () => {
		const { subject, text } = await renderText('report.reminder', reminder, reminderNew, 'en');
		assert.equal(subject, 'Time to submit your small group report');
		assert.match(text, /Hi Roberto Aguilar, thank you for shepherding Jóvenes Bello Horizonte this week\./);
		assert.match(text, /please submit this week’s report so the elders can pray with you and care for your group\./);
		assert.match(text, /Weekly reminder/i);
		assert.match(text, /Submit report/);
		assert.match(text, /You’re getting this because you lead or co-lead an open small group\./);
		assert.ok(text.includes(url));
	});

	it('single group, no draft, Spanish', async () => {
		const { subject, text } = await renderText('report.reminder', reminder, reminderNew, 'es');
		assert.equal(subject, 'Es momento de enviar el reporte de tu grupo pequeño');
		assert.match(text, /Hola Roberto Aguilar, gracias por cuidar y servir a Jóvenes Bello Horizonte esta semana\./);
		assert.match(text, /Enviar reporte/);
		assert.match(text, /Recibes este correo porque lideras o co-lideras un grupo pequeño activo\./);
	});

	it('single group with a draft, English', async () => {
		const data = { ...reminder, groups: reminderGroupsDraft };
		const { subject, text } = await renderText('report.reminder', data, reminderEdit, 'en');
		assert.equal(subject, 'Don’t forget to submit your small group report draft');
		assert.match(text, /You have a saved draft that hasn’t been submitted yet—when you have a moment/);
		assert.match(text, /Review & submit draft/);
	});

	it('single group with a draft, Spanish', async () => {
		const data = { ...reminder, groups: reminderGroupsDraft };
		const { subject, text } = await renderText('report.reminder', data, reminderEdit, 'es');
		assert.equal(subject, 'No olvides enviar el borrador del reporte de tu grupo pequeño');
		assert.match(text, /Tienes un borrador guardado que aún no ha sido enviado; cuando tengas un momento/);
		assert.match(text, /Revisar y enviar borrador/);
	});

	it('several groups, English, keeps the given order and flags drafts', async () => {
		const data = { ...reminder, groups: [...reminderGroupsMulti].reverse() };
		const { subject, text } = await renderText('report.reminder', data, reminderList, 'en');
		assert.equal(subject, 'Time to submit your small group reports');
		assert.match(text, /thank you for shepherding your small groups this week\./);
		assert.match(text, /Open reports/);
		const villa = text.indexOf('Matrimonios Villa Fontana');
		const bello = text.indexOf('Jóvenes Bello Horizonte');
		assert.ok(villa !== -1 && bello > villa, 'groups stay in the order sent');
		assert.match(text, /Jóvenes Bello Horizonte — draft saved, not submitted yet/);
		assert.doesNotMatch(text, /Matrimonios Villa Fontana — /);
	});

	it('several groups, Spanish', async () => {
		const data = { ...reminder, groups: reminderGroupsMulti };
		const { subject, text } = await renderText('report.reminder', data, reminderList, 'es');
		assert.equal(subject, 'Es momento de enviar los reportes de tus grupos pequeños');
		assert.match(text, /gracias por cuidar y servir a tus grupos pequeños esta semana\./);
		assert.match(text, /Abrir reportes/);
		assert.match(text, /Jóvenes Bello Horizonte — borrador guardado, aún sin enviar/);
	});
});

describe('report.reminder weekly verse', () => {
	const en = [
		'Romans 12:11',
		'Galatians 6:9',
		'Colossians 3:23–24',
		'1 Corinthians 15:58',
		'Ecclesiastes 9:10',
		'Proverbs 21:5',
		'2 Peter 1:5–7',
	];
	const es = [
		'Romanos 12:11',
		'Gálatas 6:9',
		'Colosenses 3:23–24',
		'1 Corintios 15:58',
		'Eclesiastés 9:10',
		'Proverbios 21:5',
		'2 Pedro 1:5–7',
	];

	// The index of the one reference the email carries for that week.
	async function verseOf(weekStart: string, locale: Locale) {
		const { text } = await renderText('report.reminder', { ...reminder, weekStart }, reminderNew, locale);
		const found = (locale === 'en' ? en : es).flatMap((reference, index) =>
			text.includes(`— ${reference}`) ? [index] : [],
		);
		assert.equal(found.length, 1, `exactly one verse for ${weekStart}`);
		return found[0] as number;
	}

	it('counts whole days from 1970-01-01, seven days per entry', async () => {
		// Days 0-6 are entry 0 (1970-01-04 is the first Sunday), days 7-13 entry 1, and so on.
		assert.equal(await verseOf('1970-01-04', 'en'), 0);
		assert.equal(await verseOf('1970-01-11', 'en'), 1);
		assert.equal(await verseOf('1970-01-18', 'en'), 2);
		assert.equal(await verseOf('1970-02-22', 'en'), 7 % 7);
	});

	it('advances one entry every church Sunday, then wraps', async () => {
		const start = Date.UTC(2026, 10, 22); // Sunday, November 22, 2026
		const seen: number[] = [];
		for (let week = 0; week < 15; week++) {
			seen.push(await verseOf(new Date(start + week * 7 * 86_400_000).toISOString().slice(0, 10), 'en'));
		}
		assert.equal(new Set(seen.slice(0, 7)).size, 7);
		seen.forEach((index, week) => {
			assert.equal(index, ((seen[0] as number) + week) % 7);
		});
	});

	it('picks the same entry in both languages', async () => {
		assert.equal(await verseOf('2026-11-22', 'es'), await verseOf('2026-11-22', 'en'));
	});
});

const careLogShared = {
	actorName: 'Roberto Aguilar',
	kind: 'visit',
	occurredOn: '2026-12-04',
	reason: 'elder',
} as const;
const careLogPath = '/care-log/42';

describe('care-log.shared data', () => {
	for (const kind of ['call', 'message', 'meeting', 'visit', 'heard', 'note'] as const) {
		it(`accepts kind ${kind}`, () => {
			const data = { ...careLogShared, kind };
			assert.deepEqual(validate('care-log.shared', data, careLogPath)?.data, data);
		});
	}

	it('trims actorName', () => {
		assert.deepEqual(
			validate('care-log.shared', { ...careLogShared, actorName: '  Roberto Aguilar  ' }, careLogPath)?.data,
			careLogShared,
		);
	});

	const invalid: Record<string, unknown> = {
		'unknown kind': { ...careLogShared, kind: 'email' },
		'missing kind': { ...careLogShared, kind: undefined },
		'other reason': { ...careLogShared, reason: 'leader' },
		'missing reason': { ...careLogShared, reason: undefined },
		'occurredOn not ISO': { ...careLogShared, occurredOn: '12/04/2026' },
		'occurredOn with time': { ...careLogShared, occurredOn: '2026-12-04T00:00:00Z' },
		'missing occurredOn': { ...careLogShared, occurredOn: undefined },
		'blank actorName': { ...careLogShared, actorName: '   ' },
		'actorName over 200 chars': { ...careLogShared, actorName: 'A'.repeat(201) },
		'missing actorName': { ...careLogShared, actorName: undefined },
		'extra key (lock-screen rule: notes)': { ...careLogShared, notes: 'Private details' },
		'extra key (lock-screen rule: people)': { ...careLogShared, people: ['Ana'] },
		'not an object': 'shared',
	};
	for (const [name, data] of Object.entries(invalid)) {
		it(`rejects ${name}`, () => {
			assert.equal(validate('care-log.shared', data, careLogPath), null);
		});
	}
});

describe('care-log.shared path', () => {
	it('accepts /care-log/{id}', () => {
		assert.ok(validate('care-log.shared', careLogShared, '/care-log/1'));
		assert.ok(validate('care-log.shared', careLogShared, '/care-log/9876543'));
	});

	const wrong = [
		'/care-log/42/',
		'/care-log/42?x=1',
		'/care-log/42#x',
		'/care-log/0',
		'/care-log/042',
		'/care-log/',
		'/care-log/abc',
		'/care-log/42/edit',
		'/care-logs/42',
		'care-log/42',
		'//evil.example/care-log/42',
		'https://evil.example/care-log/42',
		'/care-log/42\n',
		'/groups/reports/812',
		'',
	];
	for (const path of wrong) {
		it(`rejects ${JSON.stringify(path)}`, () => {
			assert.equal(validate('care-log.shared', careLogShared, path), null);
		});
	}

	it('stays off the report templates', () => {
		assert.equal(validate('report.submitted', held, careLogPath), null);
		assert.equal(validate('report.reminder', reminder, careLogPath), null);
	});
});

describe('care-log.shared rendering', () => {
	// 2026-12-04 is a Friday.
	const kinds = [
		['call', 'call', 'llamada'],
		['message', 'messages', 'mensajes'],
		['meeting', 'meeting', 'reunión'],
		['visit', 'visit', 'visita'],
		['heard', 'something heard', 'algo que supimos'],
		['note', 'note', 'nota'],
	] as const;

	const careLogUrl = 'https://staff.example.com/care-log/42';

	for (const [kind, enKind, esKind] of kinds) {
		it(`${kind}, English`, async () => {
			const { subject, text } = await renderText(
				'care-log.shared',
				{ ...careLogShared, kind },
				careLogPath,
				'en',
				careLogUrl,
			);
			assert.equal(subject, 'Roberto Aguilar shared a care log entry with the elders');
			assert.ok(
				text.includes(
					`Roberto Aguilar wants the elders to know about this ${enKind} from Fri, Dec 4. Open it to read it.`,
				),
			);
			assert.match(text, /Open entry/);
			assert.match(text, /You’re getting this because you’re an elder\. You can turn off these emails in My profile\./);
			assert.ok(text.includes(careLogUrl));
		});

		it(`${kind}, Spanish`, async () => {
			const { subject, text } = await renderText(
				'care-log.shared',
				{ ...careLogShared, kind },
				careLogPath,
				'es',
				careLogUrl,
			);
			assert.equal(subject, 'Roberto Aguilar compartió un registro de cuidado con los ancianos');
			assert.ok(
				text.includes(
					`Roberto Aguilar quiere que los ancianos sepan de este registro (${esKind}) del vie 4 dic. Ábrelo para leerlo.`,
				),
			);
			assert.match(text, /Abrir registro/);
			assert.match(text, /Recibes este correo porque eres anciano\. Puedes desactivar estos correos en Mi perfil\./);
			assert.ok(text.includes(careLogUrl));
		});
	}

	it('formats a year-boundary date as the UTC calendar day', async () => {
		const { text } = await renderText(
			'care-log.shared',
			{ ...careLogShared, occurredOn: '2026-01-01' },
			careLogPath,
			'en',
			careLogUrl,
		);
		assert.ok(text.includes('from Thu, Jan 1.'));
	});
});

const conversation = {
	actorName: 'Roberto Aguilar',
	kind: 'visit',
	occurredOn: '2026-12-04',
	reason: 'onEntry',
	startedBy: 'elders',
} as const;
const conversationTemplates = ['care-log-conversation.new', 'care-log-conversation.reply'] as const;

describe('care-log-conversation data and path', () => {
	for (const template of conversationTemplates) {
		it(`${template} accepts every kind, reason and startedBy`, () => {
			for (const kind of ['call', 'message', 'meeting', 'visit', 'heard', 'note'] as const) {
				assert.ok(validate(template, { ...conversation, kind }, careLogPath));
			}
			for (const reason of ['onEntry', 'commented', 'elder'] as const) {
				assert.ok(validate(template, { ...conversation, reason }, careLogPath));
			}
			for (const startedBy of ['elders', 'leaders'] as const) {
				assert.ok(validate(template, { ...conversation, startedBy }, careLogPath));
			}
		});

		const wrong: Record<string, unknown> = {
			'unknown kind': { ...conversation, kind: 'email' },
			'other reason': { ...conversation, reason: 'leader' },
			'missing reason': { ...conversation, reason: undefined },
			'other startedBy': { ...conversation, startedBy: 'members' },
			'missing startedBy': { ...conversation, startedBy: undefined },
			'missing kind': { ...conversation, kind: undefined },
			'missing actorName': { ...conversation, actorName: undefined },
			'missing occurredOn': { ...conversation, occurredOn: undefined },
			'occurredOn with time': { ...conversation, occurredOn: '2026-12-04T00:00:00Z' },
			'blank actorName': { ...conversation, actorName: '  ' },
			'actorName over 200 chars': { ...conversation, actorName: 'A'.repeat(201) },
			'extra key (comment text)': { ...conversation, comment: 'Private details' },
		};
		for (const [name, data] of Object.entries(wrong)) {
			it(`${template} rejects ${name}`, () => {
				assert.equal(validate(template, data, careLogPath), null);
			});
		}

		for (const path of [
			'/care-log/42/',
			'/care-log/42?x=1',
			'/care-log/0',
			'/care-log/01',
			'/care-log/abc',
			'/groups/reports/812',
			'',
		]) {
			it(`${template} rejects path ${JSON.stringify(path)}`, () => {
				assert.equal(validate(template, conversation, path), null);
			});
		}
	}
});

describe('care-log-conversation rendering', () => {
	const careLogUrl = 'https://staff.example.com/care-log/42';
	const why = {
		en: {
			onEntry: 'You’re getting this because you’re on this entry. You can turn off these emails in My profile.',
			commented: 'You’re getting this because you commented in it. You can turn off these emails in My profile.',
			elder: 'You’re getting this because it was shared with the elders. You can turn off these emails in My profile.',
		},
		es: {
			onEntry: 'Recibes este correo porque estás en este registro. Puedes desactivar estos correos en Mi perfil.',
			commented: 'Recibes este correo porque comentaste en ella. Puedes desactivar estos correos en Mi perfil.',
			elder: 'Recibes este correo porque se compartió con los ancianos. Puedes desactivar estos correos en Mi perfil.',
		},
	} as const;

	for (const reason of ['onEntry', 'commented', 'elder'] as const) {
		it(`new, English, ${reason}`, async () => {
			const { subject, text } = await renderText(
				'care-log-conversation.new',
				{ ...conversation, reason },
				careLogPath,
				'en',
				careLogUrl,
			);
			assert.equal(subject, 'Roberto Aguilar started a conversation on a care log entry');
			assert.ok(text.includes('Visit · Fri, Dec 4'));
			assert.ok(text.includes('Open the entry to read and reply.'));
			assert.match(text, /Open conversation/);
			assert.ok(text.includes(why.en[reason]));
			assert.ok(text.includes(careLogUrl));
		});

		it(`reply, Spanish, ${reason}`, async () => {
			const { subject, text } = await renderText(
				'care-log-conversation.reply',
				{ ...conversation, reason },
				careLogPath,
				'es',
				careLogUrl,
			);
			assert.equal(subject, 'Roberto Aguilar respondió en un registro de cuidado');
			assert.ok(text.includes('Visita · vie 4 dic'));
			assert.ok(text.includes('Abre el registro para leer y responder.'));
			assert.match(text, /Abrir conversación/);
			assert.ok(text.includes(why.es[reason]));
			assert.ok(text.includes(careLogUrl));
		});
	}

	it('new, Spanish and reply, English subjects', async () => {
		const es = await renderText('care-log-conversation.new', conversation, careLogPath, 'es', careLogUrl);
		assert.equal(es.subject, 'Roberto Aguilar inició una conversación en un registro de cuidado');
		const en = await renderText('care-log-conversation.reply', conversation, careLogPath, 'en', careLogUrl);
		assert.equal(en.subject, 'Roberto Aguilar replied on a care log entry');
	});
});

describe('church footer (multi-tenancy rule 21)', () => {
	it('names the church and ministry inside the provider, and not outside it', async () => {
		const data = { actorName: 'Ana', kind: 'call', occurredOn: '2026-10-08', reason: 'elder' };
		const validated = validate('care-log.shared', data, '/care-log/3');
		assert.ok(validated);
		const { react } = validated.render({ url, locale: 'en' });
		assert.equal((await render(react, { plainText: true })).includes('Petra Managua'), false);
		const wrapped = await render(
			createElement(
				EmailChurchProvider,
				{ value: { churchName: 'Petra Managua', ministryName: 'Ministerio Cristiano Petra' } },
				react,
			),
			{ plainText: true },
		);
		assert.ok(wrapped.includes('Petra Managua'));
		assert.ok(wrapped.includes('Ministerio Cristiano Petra'));
	});
});
