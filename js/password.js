export async function changePassword(supabase, currentPassword, newPassword) {
  if (!currentPassword) throw new Error('Saisissez votre mot de passe actuel.');
  if ([...newPassword].length < 12 || new TextEncoder().encode(newPassword).length > 72) {
    throw new Error('Le nouveau mot de passe doit contenir au moins 12 caractères et 72 octets maximum.');
  }
  if (currentPassword === newPassword) {
    throw new Error('Choisissez un mot de passe différent du mot de passe actuel.');
  }

  const { data, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!data.user?.email) throw new Error('Session invalide. Reconnectez-vous.');

  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: data.user.email,
    password: currentPassword,
  });
  if (signInError) {
    if (signInError.status === 400) throw new Error('Mot de passe actuel incorrect.');
    throw signInError;
  }

  const { error } = await supabase.auth.updateUser({
    current_password: currentPassword,
    password: newPassword,
  });
  if (error) throw error;
}
