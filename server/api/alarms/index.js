/**
 * 'api/alarms': Alarms API to GET/POST alarms data
 */

var express = require("express");
const authJwt = require('../jwt-helper');
var runtime;
var secureFnc;
var checkGroupsFnc;

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    app: function() {
        var alarmsApp = express();
        alarmsApp.use(function(req, res, next) {
            if (!runtime.project) {
                res.status(404).end();
            } else {
                next();
            }
        });

        /**
         * GET current Alarms
         * Take from alarms storage and reply
         */
        alarmsApp.get("/api/alarms", secureFnc, function(req, res) {
            const permission = checkGroupsFnc(req);
			 if (res.statusCode === 403) {
                runtime.logger.error("api get alarms: Tocken Expired");
            } else {
                try {
                    var filter = req.query.filter ? JSON.parse(req.query.filter) : null;
                    var result = runtime.alarmsMgr.getAlarmsValues(filter, permission);
                    // res.header("Access-Control-Allow-Origin", "*");
                    // res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
                    if (result) {
                        res.json(result);
                    } else {
                        res.end();
                    }
                } catch (err) {
                    if (err.code) {
                        res.status(400).json({error:err.code, message: err.message});
                    } else {
                        res.status(400).json({error:"unexpected_error", message:err.toString()});
                    }
                    runtime.logger.error("api get alarms: " + err.message);
                }
			}
        });

        /**
         * GET Alarms history, newest first
         * Query: start, end (ms), filter (JSON like /api/alarms),
         * limit (page size, max 1000), before + beforeSn (ontime and sn of the last entry already loaded)
         */
        alarmsApp.get("/api/alarmsHistory", secureFnc, function(req, res) {
            const permission = checkGroupsFnc(req);
			if (res.statusCode === 403) {
                runtime.logger.error("api get alarms: Tocken Expired");
            } else {
                let query;
                try {
                    query = _parseHistoryQuery(req.query);
                } catch (err) {
                    res.status(400).json({error:"invalid_query", message: err.message});
                    return;
                }
                runtime.alarmsMgr.getAlarmsHistory(query, permission).then(result => {
                    // res.header("Access-Control-Allow-Origin", "*");
                    // res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
                    if (result) {
                        res.json(result);
                    } else {
                        res.end();
                    }
                }).catch(function(err) {
                    if (err.code) {
                        res.status(400).json({error:err.code, message: err.message});
                    } else {
                        res.status(400).json({error:"unexpected_error", message:err.toString()});
                    }
                    runtime.logger.error("api get alarms: " + err.message);
                });
			}
        });

        /**
         * POST Alarm ACK
         * Set alarm ack
         */
        alarmsApp.post("/api/alarmack", secureFnc, function(req, res, next) {
            const permission = checkGroupsFnc(req);
			 if (res.statusCode === 403) {
                runtime.logger.error("api post alarms: Tocken Expired");
            } else {
                runtime.alarmsMgr.setAlarmAck(req.body.params, req.userId, permission).then(function(data) {
                    res.end();
                }).catch(function(err) {
                    if (err.code) {
                        res.status(err.code).json({error:err.code, message: err.message});
                    } else {
                        res.status(400).json({error:"unexpected_error", message:err.toString()});
                    }
                    runtime.logger.error("api post alarm-ack: " + err.message);
                });
		  }
        });

        /**
         * POST Alarms clear
         */
        alarmsApp.post("/api/alarmsClear", secureFnc, function(req, res, next) {
            const permission = checkGroupsFnc(req);
			 if (res.statusCode === 403) {
                runtime.logger.error("api post alarms: Tocken Expired");
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                runtime.logger.error("api post alarms: Unauthorized");
            } else {
            runtime.alarmsMgr.clearAlarms(req.body.params).then(function() {
                runtime.alarmsMgr.reset();
                res.end();
            }).catch(function(err) {
                if (err.code) {
                    res.status(400).json({error:err.code, message: err.message});
                } else {
                    res.status(400).json({error:"unexpected_error", message:err.toString()});
                }
                runtime.logger.error("api post alarms-clear: " + err.message);
            });
		  }
        });
        return alarmsApp;
    }
}

const HISTORY_MAX_LIMIT = 1000;

/**
 * Build the alarms history query from the request parameters
 */
function _parseHistoryQuery(params) {
    const query = { start: params.start, end: params.end };
    if (params.filter) {
        query.filter = JSON.parse(params.filter);
    }
    if (params.limit !== undefined) {
        const limit = parseInt(params.limit);
        if (!(limit > 0)) {
            throw new Error('limit must be a positive number');
        }
        query.limit = Math.min(limit, HISTORY_MAX_LIMIT);
    }
    if (params.before !== undefined) {
        const ontime = Number(params.before);
        const sn = params.beforeSn !== undefined ? Number(params.beforeSn) : Number.MAX_SAFE_INTEGER;
        if (!Number.isFinite(ontime) || !Number.isFinite(sn)) {
            throw new Error('before and beforeSn must be numbers');
        }
        query.before = { ontime, sn };
    }
    return query;
}
