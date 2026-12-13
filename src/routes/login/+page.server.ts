import { fail, redirect } from '@sveltejs/kit';
import { auth } from '#lib/server/auth.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => {
	if (event.locals.user) {
		redirect(302, '/');
	}
	return {};
};

export const actions: Actions = {
	signInGoogle: async () => {
		const result = await auth.api.signInSocial({
			body: {
				provider: 'google',
				callbackURL: '/'
			}
		});

		if (result.url) {
			redirect(302, result.url, { external: ['https://accounts.google.com'] });
		}

		return fail(400, { message: 'Não foi possível iniciar o login com o Google.' });
	}
};
