(() => {
	'use strict';
	const stage = document.getElementById('stage');
	const blackEl = document.getElementById('black');
	const nameEl = document.getElementById('name');
	const pool = document.getElementById('pool');
	const emit = m => window.out.emit(m);

	let opts = {
		fit: 'contain',
		fadeMs: 300,
		muted: false,
		volume: 1,
		loopVideo: false,
		showName: false,
		videoFadeMs: 1500,
		videoAudioFadeMs: 1500,
		bgType: 'color',
		bgColor: '#000000',
		bgImage: ''
	};

	let current = null;
	let blackOn = true, seq = 0, zTop = 1;
	let pendingId = null;
	const cache = new Map();

	const mediaErr = e => !e ? 'Ошибка воспроизведения'
		: e.code === 3 ? 'Файл повреждён или кодек не поддерживается (попробуйте перекодировать в MP4/H.264)'
			: e.code === 4 ? 'Формат/кодек не поддерживается или файл недоступен' : 'Ошибка воспроизведения';

	const withTimeout = (p, ms, msg) => new Promise((res, rej) => {
		const t = setTimeout(() => rej(new Error(msg)), ms);
		p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
	});

	const setVol = v => { v.volume = Math.min(1, Math.max(0, opts.volume * (v._g === undefined ? 1 : v._g))); };

	function ramp(v, to, ms) {
		clearInterval(v._ramp);
		const from = v._g === undefined ? 1 : v._g;
		if (ms <= 0 || from === to) { v._g = to; setVol(v); return; }
		const t0 = performance.now();
		v._ramp = setInterval(() => {
			const k = Math.min(1, (performance.now() - t0) / ms);
			v._g = from + (to - from) * k;
			setVol(v);
			if (k >= 1) { clearInterval(v._ramp); v._ramp = 0; }
		}, 30);
	}

	const applyAudio = v => { v.muted = opts.muted; v.loop = opts.loopVideo; setVol(v); };
	const fadeOKFor = (v, ms) => ms > 0 && isFinite(v.duration) && v.duration >= 3 * ms / 1000;

	function loadImage(item) {
		const img = new Image();
		img.decoding = 'async';
		img.src = item.url;
		return img.decode().then(() => img, () => { throw new Error('Файл повреждён или формат не поддерживается'); });
	}

	const release = el => {
		if (el && el.tagName === 'VIDEO') {
			clearInterval(el._ramp);
			el.pause();
			el.removeAttribute('src');
			el.load();
			el.remove();
		}
	};

	function loadVideo(item) {
		return new Promise((res, rej) => {
			const v = document.createElement('video');
			v.preload = 'auto';
			v.muted = true;
			v.playsInline = true;
			v.disablePictureInPicture = true;
			pool.appendChild(v);
			const fail = m => { clearTimeout(to); release(v); rej(new Error(m)); };
			const to = setTimeout(() => fail('Таймаут загрузки видео'), 10000);
			v.onloadeddata = () => { clearTimeout(to); res(v); };
			v.onerror = () => fail(mediaErr(v.error));
			v.src = item.url;
			v.load();
		});
	}

	function prepare(item) {
		let e = cache.get(item.id);
		if (!e) {
			e = { item, el: null, ready: (item.kind === 'image' ? loadImage : loadVideo)(item) };
			e.ready.then(el => { e.el = el; }, () => { if (cache.get(item.id) === e) cache.delete(item.id); });
			cache.set(item.id, e);
		}
		return e;
	}

	function dropCache(id) {
		const e = cache.get(id);
		if (!e) return;
		cache.delete(id);
		if (!(current && current.id === id)) e.ready.then(release, () => { });
	}

	function keepOnly(ids) {
		const wait = Math.max(opts.fadeMs, opts.videoFadeMs, opts.videoAudioFadeMs) + 150;
		setTimeout(() => {
			for (const [id, e] of cache) {
				if (ids.has(id) || id === pendingId || (current && current.id === id) || stage.querySelector(`[data-id="${id}"]`)) continue;
				cache.delete(id);
				e.ready.then(release, () => { });
			}
		}, wait);
	}

	const firstFrame = v => new Promise(r => {
		if (!v.requestVideoFrameCallback) return r();
		const t = setTimeout(r, 400);
		v.requestVideoFrameCallback(() => { clearTimeout(t); r(); });
	});

	const updateName = () => {
		nameEl.textContent = current ? current.name : '';
		nameEl.style.display = opts.showName && current && !blackOn ? 'block' : 'none';
	};

	function endFade(v) {
		if (!current || current.el !== v || v.loop || v.paused || !isFinite(v.duration)) return;
		const remMs = (v.duration - v.currentTime) * 1000;

		if (!v._fadingPic && fadeOKFor(v, opts.videoFadeMs) && remMs <= opts.videoFadeMs) {
			v._fadingPic = true;
			const ms = Math.max(100, remMs);
			current.layer.style.transition = `opacity ${ms}ms linear`;
			current.layer.style.opacity = 0;
		}

		if (!v._fadingAudio && fadeOKFor(v, opts.videoAudioFadeMs) && remMs <= opts.videoAudioFadeMs) {
			v._fadingAudio = true;
			const ms = Math.max(100, remMs);
			ramp(v, 0, ms);
		}
	}

	function bindVideo(v, item) {
		const t = () => emit({ type: 'time', id: item.id, t: v.currentTime, d: v.duration || 0, paused: v.paused });
		v.ontimeupdate = () => { t(); endFade(v); };
		v.onpause = t;
		v.onplay = t;
		v.onended = () => emit({ type: 'ended', id: item.id });
		v.onerror = () => emit({ type: 'error', id: item.id, message: mediaErr(v.error) });
	}

	function applyBg() {
		if (!blackEl) return;
		if (opts.bgType === 'image' && opts.bgImage) {
			blackEl.style.backgroundColor = '#000';
			blackEl.style.backgroundImage = `url("${opts.bgImage}")`;
			blackEl.style.backgroundSize = 'contain';
			blackEl.style.backgroundPosition = 'center';
			blackEl.style.backgroundRepeat = 'no-repeat';
		} else {
			blackEl.style.backgroundImage = 'none';
			blackEl.style.backgroundColor = opts.bgColor || '#000';
		}
	}

	function setBlack(on, resume = true) {
		const changed = on !== blackOn;
		blackOn = on;

		const ms = Math.max(0, Number(opts.fadeMs) || 0);
		blackEl.style.display = 'block';
		blackEl.style.transition = ms > 0 ? `opacity ${ms}ms ease` : 'none';
		blackEl.style.opacity = on ? '1' : '0';

		if (changed && current && current.kind === 'video') {
			if (on) {
				current.resume = !current.el.paused;
				current.el.pause();
			} else if (resume && current.resume) {
				current.el.play().catch(() => { });
			}
		}

		updateName();
		if (changed) emit({ type: 'black', on });
	}

	function seek(t) {
		if (!current || current.kind !== 'video' || !current.el) return;
		const v = current.el;
		const dur = isFinite(v.duration) ? v.duration : 0;
		let nt = Math.max(0, Math.min(dur, Number(t) || 0));
		if (dur > 0.1 && nt > dur - 0.05) nt = dur - 0.05;

		v._fadingPic = false;
		v._fadingAudio = false;
		v._fadingOut = false;
		clearInterval(v._ramp);
		v._ramp = 0;
		v._g = 1;
		applyAudio(v);

		current.layer.style.transition = 'none';
		current.layer.style.opacity = 1;

		try { v.currentTime = nt; } catch { }
		emit({ type: 'time', id: current.id, t: v.currentTime, d: v.duration || 0, paused: v.paused });
	}

	async function tryShow(item, my, fresh) {
		if (fresh) dropCache(item.id);
		let el = await prepare(item).ready;
		if (my !== seq) return false;

		if (item.kind === 'image' && item.ext === '.gif') {
			el = new Image();
			el.src = item.url;
			await el.decode();
			if (my !== seq) return false;
		}

		// Тот же элемент уже на экране — просто перезапуск
		if (current && current.el === el) {
			current.layer.style.transition = 'none';
			current.layer.style.opacity = 1;
			setBlack(false, false);
			if (item.kind === 'video') {
				el._fadingPic = false;
				el._fadingAudio = false;
				el._fadingOut = false;
				const aFin = fadeOKFor(el, opts.videoAudioFadeMs);
				el._g = aFin ? 0 : 1;
				applyAudio(el);
				bindVideo(el, item);
				el.currentTime = 0;
				await withTimeout(el.play(), 5000, 'Видео не запустилось');
				if (aFin) ramp(el, 1, opts.videoAudioFadeMs);
			}
			return true;
		}

		const wasBlack = blackOn;
		const layer = document.createElement('div');
		layer.className = 'layer fit-' + opts.fit;
		layer.dataset.id = item.id;
		layer.style.zIndex = ++zTop;
		layer.appendChild(el);
		stage.appendChild(layer);

		let audioFin = false;
		if (item.kind === 'video') {
			try {
				el._fadingPic = false;
				el._fadingAudio = false;
				el._fadingOut = false;
				audioFin = fadeOKFor(el, opts.videoAudioFadeMs);
				el._g = audioFin ? 0 : 1;
				applyAudio(el);
				bindVideo(el, item);
				el.currentTime = 0;
				await withTimeout(el.play(), 5000, 'Видео не запустилось');
				await firstFrame(el);
				if (my !== seq) { el.pause(); pool.appendChild(el); layer.remove(); return false; }
				if (el.readyState < 2) throw new Error('Видео не отдало кадры');
			} catch (err) {
				el.pause();
				pool.appendChild(el);
				layer.remove();
				throw err;
			}
		}

		const prev = current;
		current = {
			id: item.id,
			el,
			kind: item.kind,
			layer,
			name: item.name.replace(/\.[^.]+$/, ''),
			resume: false
		};

		const inMs = opts.fadeMs;

		if (wasBlack) {
			// Фон уже виден сверху (#black). Новый слой кладём сразу непрозрачным,
			// а растворяем сам фон — получится чистый кроссфейд фон → файл за fadeMs.
			layer.style.transition = 'none';
			layer.style.opacity = 1;
			setBlack(false, false);
		} else {
			// Переход между двумя файлами — кроссфейд слоёв за fadeMs
			layer.getBoundingClientRect();
			layer.style.transition = inMs > 0 ? `opacity ${inMs}ms ease` : 'none';
			layer.style.opacity = 1;
			setBlack(false, false);
		}

		if (audioFin) ramp(el, 1, opts.videoAudioFadeMs);
		if (prev && prev.kind === 'video') ramp(prev.el, 0, opts.fadeMs);
		updateName();

		const cleanup = () => {
			for (const l of [...stage.children]) {
				if (l !== layer && Number(l.style.zIndex) < Number(layer.style.zIndex)) {
					const v = l.querySelector('video');
					if (v) {
						v.pause();
						const cached = [...cache.values()].some(x => x.el === v);
						if (cached) pool.appendChild(v); else release(v);
					}
					l.remove();
				}
			}
		};

		const cleanupMs = Math.max(opts.fadeMs, inMs) + 50;
		if (cleanupMs > 0) setTimeout(cleanup, cleanupMs); else cleanup();
		return true;
	}

	async function show(item, o) {
		const my = ++seq, t0 = performance.now();
		pendingId = item.id;
		opts = { ...opts, ...o };

		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const ok = await tryShow(item, my, attempt > 0);
				if (ok) emit({ type: 'shown', id: item.id, ms: Math.round(performance.now() - t0) });
				return;
			} catch (err) {
				if (my !== seq) return;
				if (attempt === 0 && item.kind === 'video') { dropCache(item.id); continue; }
				emit({ type: 'error', id: item.id, message: err.message || String(err) });
				return;
			}
		}
	}

	function applyOpts(o) {
		opts = { ...opts, ...o };
		applyBg();
		if (current) {
			current.layer.className = 'layer fit-' + opts.fit;
			if (current.kind === 'video') applyAudio(current.el);
		}
		updateName();
	}

	window.out.onCmd(m => {
		switch (m.type) {
			case 'show': show(m.item, m.opts); break;
			case 'setVolume':
				if (m.volume !== undefined) opts.volume = Math.min(1, Math.max(0, Number(m.volume) || 0));
				if (m.muted !== undefined) opts.muted = !!m.muted;
				if (current && current.kind === 'video') applyAudio(current.el);
				break;
			case 'preload':
				(m.items || []).forEach(it => prepare(it).ready.catch(() => { }));
				keepOnly(new Set((m.items || []).map(i => i.id)));
				break;
			case 'opts': applyOpts(m.opts); break;
			case 'black': setBlack(!!m.on); break;
			case 'toggleVideo':
				if (!blackOn && current && current.kind === 'video') {
					current.el.paused ? current.el.play().catch(() => { }) : current.el.pause();
				}
				break;
			case 'seek':
				seek(m.t !== undefined ? m.t : m.time);
				break;
		}
	});

	applyBg();
	blackEl.style.display = 'block';
	blackEl.style.opacity = blackOn ? '1' : '0';
	emit({ type: 'ready' });
})();