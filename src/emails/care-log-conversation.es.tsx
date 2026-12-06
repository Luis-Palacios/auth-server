import { CareLogConversationEmail, careLogConversationPreviewProps } from './care-log-conversation.js';

// Spanish preview for `pnpm email:dev`.
export default function CareLogConversationEsPreview() {
	return <CareLogConversationEmail locale="es" {...careLogConversationPreviewProps} />;
}
