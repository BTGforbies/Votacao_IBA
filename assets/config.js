// Use somente a chave PUBLICÁVEL (sb_publishable_...) ou anon do Supabase.
// Nunca use service_role, sb_secret_... ou uma senha neste arquivo público.
export const config = Object.freeze({
  supabaseUrl: '',
  supabaseKey: '',
  // Só ative para ensaios. Uma demonstração nunca envia votos ao banco.
  demo: false,
  electionId: 'iba-melhores-do-ano-2026',
});
