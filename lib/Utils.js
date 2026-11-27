const moment = require('moment');

exports.isValidPhoneNumber = (number) => {
    const phoneRegex = /^[0-9]{10,15}$/;
    return phoneRegex.test(number);
};

exports.isValidGroupId = (groupId) => {
    // ID grup WhatsApp adalah deret digit 12-32 diikuti "@g.us".
    // Versi lama hanya menerima tepat 18 digit sehingga grup ber-ID
    // lain (mis. 15 digit) selalu gagal. Batasi hanya host "@g.us"
    // agar tetap aman dan tidak menerima tujuan lain.
    const groupIdRegex = /^[0-9]{12,32}@g\.us$/;
    return groupIdRegex.test(groupId);
};

/**
 * Session/device keys are generated as hex strings (see Generate.js).
 * Restrict to a safe charset so a key can never be used for path traversal
 * (e.g. "../../etc") when building a session folder path.
 */
exports.isValidSessionKey = (key) => {
    return typeof key === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(key);
};

/**
 * Return a message that is safe to send to a client.
 * - Non-production: full message (for debugging).
 * - Production: keep messages of expected client errors (4xx / Boom), hide
 *   everything else (DB errors, stack hints) behind a generic message.
 */
exports.safeErrorMessage = (error, fallback = "Terjadi kesalahan pada server") => {
    const message = error && error.message ? String(error.message) : "";
    if (process.env.NODE_ENV !== "production") {
        return message || fallback;
    }
    const status = Number(
        (error && (error.output?.statusCode || error.statusCode)) || 0,
    );
    if (status >= 400 && status < 500 && message) {
        return message;
    }
    return fallback;
};

exports.calculateLastActive = (updatedAt) => {
    const now = moment();
    const lastActiveTime = moment(updatedAt);
    const duration = moment.duration(now.diff(lastActiveTime));

    if (duration.asMinutes() < 1) {
        return 'Baru saja';
    } else if (duration.asHours() < 1) {
        return `${Math.floor(duration.asMinutes())} menit yang lalu`;
    } else if (duration.asDays() < 1) {
        return `${Math.floor(duration.asHours())} jam yang lalu`;
    } else {
        return `${Math.floor(duration.asDays())} hari yang lalu`;
    }
}

function getValidSessionRole(req) {
    const role = req && req.session && req.session.user && req.session.user.role;
    return role === 'admin' || role === 'client' ? role : null;
}

function clearInvalidSession(req, res, callback) {
    if (!req.session) return callback();

    delete req.session.user;
    if (typeof req.session.destroy === 'function') {
        return req.session.destroy(() => {
            res.clearCookie('wapi.sid');
            callback();
        });
    }

    callback();
}

exports.authMiddleware = (req, res, next) => {
    if (!req.session.user) {
        return res.redirect('/auth/login');
    }

    if (!getValidSessionRole(req)) {
        return clearInvalidSession(req, res, () => res.redirect('/auth/login'));
    }

    next();
};


exports.redirectIfLoggedIn = (req, res, next) => {
    if (req.session.user) {
        const role = getValidSessionRole(req);
        if (!role) {
            return clearInvalidSession(req, res, next);
        }
        return res.redirect(`/${role}`);
    }
    next();
};

exports.requireRole = (role) => {
    return function (req, res, next) {
        if (!req.session.user) {
            return res.redirect('/auth/login');
        }

        const sessionRole = getValidSessionRole(req);
        if (!sessionRole) {
            return clearInvalidSession(req, res, () => res.redirect('/auth/login'));
        }

        if (sessionRole !== role) {
            return res.redirect(`/${sessionRole}`);
        }

        next();
    };
};
