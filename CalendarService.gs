// ============================================================
// CalendarService.gs — Module 1: Google Calendar Integration
// ============================================================

// ── Calendar Name (used for auto-detect / auto-create) ──────
var DEDICATED_CALENDAR_NAME = 'CalendarGAS Tasks';

// Priority → GAS Calendar Color Number
// สีใน Google Calendar (string number 1-11)
// 11=แดง, 5=เหลือง, 7=ฟ้า, 10=เขียว, 8=เทา
var PRIORITY_COLOR_MAP = {
  'urgent': '11', // RED    → แดง (ด่วนมาก)
  'high':   '5',  // YELLOW → เหลือง (ด่วน)
  'normal': '7',  // CYAN   → ฟ้า (ปกติ)
  'low':    '10', // GREEN  → เขียว (ต่ำ)
  'done':   '8'   // GRAY   → เทา (เสร็จแล้ว)
};

// Priority display names (for badge)
var PRIORITY_LABELS = {
  'urgent': 'Urgent',
  'high':   'High',
  'normal': 'Normal',
  'low':    'Low'
};

// Title prefix added to finished tasks. The legacy Thai prefix is still
// recognised so tasks completed before the English UI keep working.
var DONE_PREFIX = 'Done - ';
var LEGACY_DONE_PREFIX = 'เสร็จแล้ว - ';

// Public Thai holiday calendar (Google)
var THAI_HOLIDAY_CALENDAR_ID = 'th.thai#holiday@group.v.calendar.google.com';

// Discord Webhook URL is stored strictly in GAS ScriptProperties (configured via Settings UI)
var DISCORD_WEBHOOK_URL = '';

// Flaticon UIcons rendered as PNG badges (hosted on GitHub Pages) for Discord embed icons
var DISCORD_ICON_BASE = 'https://dev2265-na.github.io/uniplan/icons/discord/';

var CalendarService = (function() {

  var INTEGRATIONS_PROP_KEY = 'uniplan_integrations_v1';

  /**
   * Read saved notification channels & calendar preferences from Script Properties.
   */
  function readIntegrationConfig() {
    var fallback = {
      channels: [],
      defaultDutyChannelId: '',
      defaultClassChannelId: '',
      primaryCalendarId: '',
      extraCalendarIds: []
    };
    try {
      var raw = PropertiesService.getScriptProperties().getProperty(INTEGRATIONS_PROP_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          fallback.channels = Array.isArray(parsed.channels) ? parsed.channels : [];
          fallback.defaultDutyChannelId = parsed.defaultDutyChannelId || '';
          fallback.defaultClassChannelId = parsed.defaultClassChannelId || '';
          fallback.primaryCalendarId = parsed.primaryCalendarId || '';
          fallback.extraCalendarIds = Array.isArray(parsed.extraCalendarIds) ? parsed.extraCalendarIds : [];
        }
      }
    } catch (e) {}

    // Seed legacy webhook as default channel if none saved yet
    if (fallback.channels.length === 0) {
      var envUrl = '';
      try { envUrl = PropertiesService.getScriptProperties().getProperty('DISCORD_WEBHOOK_URL') || ''; } catch (e) {}
      var legacyUrl = envUrl || DISCORD_WEBHOOK_URL;
      if (legacyUrl) {
        fallback.channels.push({
          id: 'default_discord',
          name: 'Discord หลัก',
          type: 'discord',
          url: legacyUrl,
          target: 'both'
        });
      }
    }
    return fallback;
  }

  function writeIntegrationConfig(cfg) {
    var clean = {
      channels: Array.isArray(cfg.channels) ? cfg.channels : [],
      defaultDutyChannelId: cfg.defaultDutyChannelId || '',
      defaultClassChannelId: cfg.defaultClassChannelId || '',
      primaryCalendarId: cfg.primaryCalendarId || '',
      extraCalendarIds: Array.isArray(cfg.extraCalendarIds) ? cfg.extraCalendarIds : []
    };
    PropertiesService.getScriptProperties().setProperty(INTEGRATIONS_PROP_KEY, JSON.stringify(clean));
    if (clean.primaryCalendarId) {
      try { PropertiesService.getUserProperties().setProperty('calendargas_calendar_id', clean.primaryCalendarId); } catch (e) {}
    }
    return clean;
  }

  function isValidDiscordWebhook(url) {
    return /^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/.test(String(url || '').trim());
  }

  /**
   * Resolve Discord Webhook URL by channelId, module default, or first configured channel.
   */
  function resolveDiscordWebhookUrl(channelId, kind) {
    var cfg = readIntegrationConfig();
    var list = cfg.channels || [];
    if (channelId) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === channelId && list[i].url) return list[i].url;
      }
    }
    var defId = kind === 'duty' ? cfg.defaultDutyChannelId : (kind === 'class' ? cfg.defaultClassChannelId : '');
    if (defId) {
      for (var j = 0; j < list.length; j++) {
        if (list[j].id === defId && list[j].url) return list[j].url;
      }
    }
    if (list.length > 0 && list[0].url) return list[0].url;
    var envUrl = '';
    try { envUrl = PropertiesService.getScriptProperties().getProperty('DISCORD_WEBHOOK_URL') || ''; } catch (e) {}
    return envUrl || DISCORD_WEBHOOK_URL || '';
  }

  /**
   * Get the dedicated calendar — honors user's selected primaryCalendarId first,
   * then falls back to legacy / cached / auto-created 'CalendarGAS Tasks'.
   */
  function getOrCreateDedicatedCalendar(preferredCalendarId) {
    var props = PropertiesService.getUserProperties();

    if (preferredCalendarId) {
      try {
        var prefCal = CalendarApp.getCalendarById(preferredCalendarId);
        if (prefCal) return prefCal;
      } catch (e) {}
    }

    var cfg = readIntegrationConfig();
    if (cfg.primaryCalendarId) {
      try {
        var cfgCal = CalendarApp.getCalendarById(cfg.primaryCalendarId);
        if (cfgCal) {
          props.setProperty('calendargas_calendar_id', cfg.primaryCalendarId);
          return cfgCal;
        }
      } catch (e) {}
    }
    
    var cachedId = props.getProperty('calendargas_calendar_id');
    
    // Try cached ID 
    if (cachedId) {
      try {
        var cal = CalendarApp.getCalendarById(cachedId);
        if (cal) return cal;
      } catch(e) {}
      // Cached ID is stale — clear it
      props.deleteProperty('calendargas_calendar_id');
    }
    
    // Search all calendars owned by user for matching name
    var calendars = CalendarApp.getAllOwnedCalendars();
    for (var i = 0; i < calendars.length; i++) {
      if (calendars[i].getName() === DEDICATED_CALENDAR_NAME) {
        props.setProperty('calendargas_calendar_id', calendars[i].getId());
        return calendars[i];
      }
    }
    
    // Not found — create a new calendar
    var newCal = CalendarApp.createCalendar(DEDICATED_CALENDAR_NAME, {
      summary: 'Calendar for the UniPlan task manager',
      color: CalendarApp.Color.INDIGO
    });
    props.setProperty('calendargas_calendar_id', newCal.getId());
    return newCal;
  }

  /**
   * Collect all relevant task calendars (primary + extra user calendars + owned 'CalendarGAS Tasks')
   * so tasks are always found even if created in a previous calendar instance.
   */
  function getAllTaskCalendars() {
    var cals = [];
    var seenIds = {};
    function addCal(c) {
      if (!c) return;
      try {
        var cid = c.getId();
        if (cid && !seenIds[cid]) {
          seenIds[cid] = true;
          cals.push(c);
        }
      } catch (e) {}
    }

    try { addCal(getOrCreateDedicatedCalendar()); } catch (e) {}

    // Include user-selected extra calendars from Settings
    try {
      var cfg = readIntegrationConfig();
      var extras = cfg.extraCalendarIds || [];
      for (var k = 0; k < extras.length; k++) {
        try {
          var ec = CalendarApp.getCalendarById(extras[k]);
          if (ec) addCal(ec);
        } catch (e) {}
      }
    } catch (e) {}

    try {
      var owned = CalendarApp.getAllOwnedCalendars();
      for (var j = 0; j < owned.length; j++) {
        if (owned[j].getName() === DEDICATED_CALENDAR_NAME) {
          addCal(owned[j]);
        }
      }
    } catch (e) {}

    return cals;
  }

  /**
   * ค้นหา Event แบบปลอดภัยจากทุก Calendar ที่เกี่ยวข้อง
   */
  function getEventSafe(eventId) {
    if (!eventId) return null;
    // วิธีที่ 1: ค้นผ่าน task calendars ทั้งหมดก่อน (แม่นยำที่สุดสำหรับ Group Calendar)
    var cals = getAllTaskCalendars();
    for (var i = 0; i < cals.length; i++) {
      try {
        var ev = cals[i].getEventById(eventId);
        if (ev) return ev;
      } catch (e) {}
    }
    // วิธีที่ 2: Global lookup fallback
    try {
      var globalEv = CalendarApp.getEventById(eventId);
      if (globalEv) return globalEv;
    } catch (e) {}
    return null;
  }

  /**
   * Map GAS event color to priority key
   */
  function colorToPriority(colorStr) {
    var colorMap = {
      'PALE_RED':  'urgent',
      'YELLOW':    'high',
      'CYAN':      'normal',
      'SAGE':      'low',
      'GRAPHITE':  'done'
    };
    // Try to match by color index
    if (!colorStr) return 'normal';
    for (var key in colorMap) {
      if (colorStr.toUpperCase().indexOf(key) !== -1) return colorMap[key];
    }
    return 'normal';
  }

  /**
   * Map event color enum to priority
   * GAS getColor() คืนค่าได้หลายรูปแบบ: "", "0"-"11", หรือ color name string
   */
  function eventColorToPriority(event) {
    try {
      var color = event.getColor();
      var c = String(color).trim();

      // Map by number (most common)
      var numMap = {
        '11': 'urgent', // PALE_RED / Tomato
        '4':  'urgent', // FLAMINGO (fallback)
        '5':  'high',   // YELLOW / Banana
        '6':  'high',   // TANGERINE
        '7':  'normal', // CYAN / Peacock
        '1':  'normal', // LAVENDER
        '2':  'normal', // SAGE fallback
        '9':  'normal', // BLUEBERRY
        '10': 'low',    // SAGE
        '3':  'low',    // BASIL
        '8':  'done',   // GRAPHITE
        '0':  'normal'  // Calendar default
      };
      if (numMap[c]) return numMap[c];

      // Map by name string (fallback)
      c = c.toUpperCase();
      if (c.indexOf('RED') !== -1   || c.indexOf('TOMATO') !== -1)    return 'urgent';
      if (c.indexOf('YELLOW') !== -1 || c.indexOf('BANANA') !== -1)   return 'high';
      if (c.indexOf('CYAN') !== -1   || c.indexOf('PEACOCK') !== -1)  return 'normal';
      if (c.indexOf('SAGE') !== -1   || c.indexOf('BASIL') !== -1)    return 'low';
      if (c.indexOf('GRAPHITE') !== -1 || c.indexOf('GREY') !== -1)   return 'done';

      // "" หรือไม่มีสี = ใช้สีปฏิทิน = ถือว่า normal
      return 'normal';
    } catch(e) {
      return 'normal';
    }
  }

  /**
   * Remove the "Done" marker (English or legacy Thai) from a title
   */
  function stripDonePrefix(title) {
    title = String(title || '');
    if (title.indexOf(DONE_PREFIX) === 0) return title.substring(DONE_PREFIX.length);
    if (title.indexOf(LEGACY_DONE_PREFIX) === 0) return title.substring(LEGACY_DONE_PREFIX.length);
    return title;
  }

  /**
   * Inclusive end of an event. All-day events end at 00:00 of the FOLLOWING day,
   * so step back one second to keep them on the right calendar day.
   */
  function inclusiveEnd(event) {
    var end = event.getEndTime();
    if (event.isAllDayEvent()) return new Date(end.getTime() - 1000);
    return end;
  }

  /**
   * Serialize a Calendar Event to JSON object
   */
  function serializeEvent(event) {
    var priority = eventColorToPriority(event);
    return {
      id:          event.getId(),
      title:       stripDonePrefix(event.getTitle()),
      description: event.getDescription() || '',
      startTime:   event.getStartTime().toISOString(),
      endTime:     inclusiveEnd(event).toISOString(),
      allDay:      event.isAllDayEvent(),
      priority:    priority,
      isDone:      priority === 'done',
      color:       event.getColor()
    };
  }

  /**
   * Fetch Thai public holidays between two dates (cached for 6 hours — public data)
   */
  function getHolidays(start, end) {
    var tz = 'Asia/Bangkok';
    var key = 'th_hol_' + Utilities.formatDate(start, tz, 'yyyyMMdd') + '_' + Utilities.formatDate(end, tz, 'yyyyMMdd');
    var cache = CacheService.getScriptCache();
    try {
      var hit = cache.get(key);
      if (hit) return JSON.parse(hit);
    } catch (ce) {}

    var holidays = [];
    try {
      var holidayCal = CalendarApp.getCalendarById(THAI_HOLIDAY_CALENDAR_ID);
      if (holidayCal) {
        holidays = holidayCal.getEvents(start, end).map(function(ev) {
          return {
            id:          ev.getId(),
            title:       ev.getTitle(),
            description: ev.getDescription() || '',
            startTime:   ev.getStartTime().toISOString(),
            endTime:     inclusiveEnd(ev).toISOString(),
            allDay:      true,
            priority:    'holiday',
            isDone:      false,
            readOnly:    true,
            color:       ''
          };
        });
        try { cache.put(key, JSON.stringify(holidays), 21600); } catch (pe) {}
      }
    } catch (he) {
      // Ignore if unable to fetch holidays
    }
    return holidays;
  }

  /**
   * Get tasks (calendar events) in a date range across all task calendars
   */
  function getTasksByDateRange(startDateStr, endDateStr) {
    try {
      var cals = getAllTaskCalendars();
      var start = new Date(startDateStr);
      var end = new Date(endDateStr);
      // Set end to end of day
      end.setHours(23, 59, 59, 999);

      var seenEventIds = {};
      var result = [];
      for (var i = 0; i < cals.length; i++) {
        try {
          var evs = cals[i].getEvents(start, end);
          for (var j = 0; j < evs.length; j++) {
            var eid = evs[j].getId();
            if (!seenEventIds[eid]) {
              seenEventIds[eid] = true;
              result.push(serializeEvent(evs[j]));
            }
          }
        } catch (calErr) {}
      }

      result = result.concat(getHolidays(start, end));

      // Sort by start time
      result.sort(function(a, b) {
        return new Date(a.startTime) - new Date(b.startTime);
      });
      return { success: true, data: result };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Validate task payload and normalise the time range.
   * Same-time-different-day is allowed; end must not be before start.
   * Identical start/end gets +1 hour so Google Calendar accepts it.
   */
  function parseTaskTimes(taskData) {
    var title = String(taskData.title || '').trim();
    if (!title) throw new Error('Task title is required');
    var start = new Date(taskData.startTime);
    var end = new Date(taskData.endTime);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) throw new Error('Invalid date or time');
    if (end.getTime() < start.getTime()) throw new Error('End time must not be before start time');
    if (end.getTime() === start.getTime()) end = new Date(start.getTime() + 60 * 60 * 1000);
    return { title: title, start: start, end: end };
  }

  /**
   * Create a new task/event
   */
  function createTask(taskData) {
    try {
      var cal = getOrCreateDedicatedCalendar();
      var t = parseTaskTimes(taskData);
      var event = cal.createEvent(t.title, t.start, t.end, {
        description: taskData.description || ''
      });
      // Set color based on priority
      var colorKey = taskData.priority || 'normal';
      if (PRIORITY_COLOR_MAP[colorKey]) {
        event.setColor(PRIORITY_COLOR_MAP[colorKey]);
      }
      return { success: true, data: serializeEvent(event) };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Update an existing task
   */
  function updateTask(eventId, taskData) {
    try {
      var event = getEventSafe(eventId);
      if (!event) return { success: false, error: 'Event not found: ' + eventId + ' (you may not have permission to edit this calendar)' };

      var t = parseTaskTimes(taskData);
      var keepDone = taskData.isDone === true;

      event.setTitle(keepDone ? DONE_PREFIX + t.title : t.title);
      event.setDescription(taskData.description || '');
      event.setTime(t.start, t.end);

      // A finished task stays finished (gray); otherwise apply the chosen priority
      var colorKey = keepDone ? 'done' : (taskData.priority || 'normal');
      if (PRIORITY_COLOR_MAP[colorKey]) {
        event.setColor(PRIORITY_COLOR_MAP[colorKey]);
      }
      return { success: true, data: serializeEvent(event) };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Move a task by a whole number of days (drag-to-reschedule), keeping its time of day
   */
  function moveTask(eventId, deltaDays) {
    try {
      var event = getEventSafe(eventId);
      if (!event) return { success: false, error: 'Event not found (you may not have permission to edit this calendar)' };
      var delta = parseInt(deltaDays, 10);
      if (isNaN(delta)) return { success: false, error: 'Invalid day offset' };

      function shift(d) { var n = new Date(d.getTime()); n.setDate(n.getDate() + delta); return n; }

      if (event.isAllDayEvent()) {
        // getEndTime() is exclusive for all-day events, which is what setAllDayDates expects
        event.setAllDayDates(shift(event.getStartTime()), shift(event.getEndTime()));
      } else {
        event.setTime(shift(event.getStartTime()), shift(event.getEndTime()));
      }
      return { success: true, data: serializeEvent(event) };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Mark task as done (change color to GRAY = 8)
   */
  function markTaskDone(eventId) {
    try {
      var event = getEventSafe(eventId);
      if (!event) return { success: false, error: 'Event not found (you may not have permission to edit this calendar)' };
      event.setColor('8'); // '8' = GRAY (Graphite) — เทา
      // Prefix the title with the "Done" marker
      var title = event.getTitle();
      if (title.indexOf(DONE_PREFIX) !== 0 && title.indexOf(LEGACY_DONE_PREFIX) !== 0) {
        event.setTitle(DONE_PREFIX + title);
      }
      return { success: true };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Mark task as undone (restore color based on priority)
   */
  function markTaskUndone(eventId, priority) {
    try {
      var event = getEventSafe(eventId);
      if (!event) return { success: false, error: 'Event not found (you may not have permission to edit this calendar)' };
      // The original priority is lost once a task is gray, so fall back to normal
      var colorKey = (priority && priority !== 'done') ? priority : 'normal';
      if (PRIORITY_COLOR_MAP[colorKey]) {
        event.setColor(PRIORITY_COLOR_MAP[colorKey]);
      }
      // Remove the "Done" marker from the title
      event.setTitle(stripDonePrefix(event.getTitle()));
      return { success: true };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Delete a task
   */
  function deleteTask(eventId) {
    try {
      var event = getEventSafe(eventId);
      if (!event) return { success: false, error: 'Event not found (you may not have permission to delete from this calendar)' };
      event.deleteEvent();
      return { success: true };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Get weekly statistics
   */
  function getWeeklyStats(weekStartStr) {
    try {
      var cals = getAllTaskCalendars();
      var weekStart = new Date(weekStartStr);
      var weekEnd = new Date(weekStartStr);
      weekEnd.setDate(weekEnd.getDate() + 6);
      weekEnd.setHours(23, 59, 59, 999);

      var seenIds = {};
      var events = [];
      for (var i = 0; i < cals.length; i++) {
        try {
          var evs = cals[i].getEvents(weekStart, weekEnd);
          for (var j = 0; j < evs.length; j++) {
            var eid = evs[j].getId();
            if (!seenIds[eid]) {
              seenIds[eid] = true;
              events.push(evs[j]);
            }
          }
        } catch (calErr) {}
      }
      var total = events.length;
      var done = 0;
      var urgentCount = 0;
      var highCount = 0;
      var normalCount = 0;
      var lowCount = 0;

      events.forEach(function(ev) {
        var p = eventColorToPriority(ev);
        if (p === 'done') { done++; }
        else if (p === 'urgent') { urgentCount++; }
        else if (p === 'high') { highCount++; }
        else if (p === 'normal') { normalCount++; }
        else if (p === 'low') { lowCount++; }
      });

      var remaining = total - done;
      var progress = total > 0 ? Math.round((done / total) * 100) : 0;

      return {
        success: true,
        data: {
          total: total,
          done: done,
          remaining: remaining,
          progress: progress,
          urgent: urgentCount,
          high: highCount,
          normal: normalCount,
          low: lowCount
        }
      };
    } catch(e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Helper: Compute exact Date object from week_start (YYYY-MM-DD) and day code (Mon..Sun) + HH:MM
   */
  function buildDutyShiftDates(weekStartStr, dayCode, startHHMM, endHHMM) {
    var dutyDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    var dayIdx = dutyDays.indexOf(dayCode);
    if (dayIdx === -1) dayIdx = 0;

    var baseDate;
    if (weekStartStr && /^\d{4}-\d{2}-\d{2}$/.test(weekStartStr)) {
      var p = weekStartStr.split('-');
      baseDate = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
    } else {
      var now = new Date();
      var dow = now.getDay();
      var diff = (dow === 0) ? -6 : 1 - dow;
      baseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
    }

    var shiftDay = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + dayIdx);
    var sp = String(startHHMM || '08:00').split(':');
    var ep = String(endHHMM || '16:00').split(':');

    var startDate = new Date(shiftDay.getFullYear(), shiftDay.getMonth(), shiftDay.getDate(), parseInt(sp[0], 10) || 0, parseInt(sp[1], 10) || 0, 0);
    var endDate = new Date(shiftDay.getFullYear(), shiftDay.getMonth(), shiftDay.getDate(), parseInt(ep[0], 10) || 0, parseInt(ep[1], 10) || 0, 0);

    // Handle overnight shifts (e.g. 23:00 - 07:00)
    if (endDate.getTime() <= startDate.getTime()) {
      endDate.setDate(endDate.getDate() + 1);
    }
    return { start: startDate, end: endDate, shiftDay: shiftDay };
  }

  /**
   * Sync duty rota assignments to Google Calendar
   * @param {Object} options { member: 'all'|string, weekStart: 'all'|string }
   */
  function syncDutyToCalendar(options) {
    try {
      options = options || {};
      var memberFilter = options.member || 'all';
      var weekStartFilter = options.weekStart || 'all';

      var dutyRes = SheetsService.getDutyData();
      if (!dutyRes || !dutyRes.success) {
        return { success: false, error: (dutyRes && dutyRes.error) || 'Could not read duty data' };
      }

      var assignments = (dutyRes.data && dutyRes.data.assignments) || [];
      var filtered = assignments.filter(function(a) {
        if (memberFilter !== 'all' && String(a.person).toLowerCase() !== String(memberFilter).toLowerCase()) return false;
        if (weekStartFilter !== 'all' && a.week_start && a.week_start !== weekStartFilter) return false;
        return true;
      });

      if (filtered.length === 0) {
        return { success: true, created: 0, skipped: 0, total: 0 };
      }

      var cal = getOrCreateDedicatedCalendar(options.calendarId);
      var created = 0;
      var skipped = 0;

      filtered.forEach(function(a) {
        var times = buildDutyShiftDates(a.week_start, a.day, a.start, a.end);
        var title = '[Duty] ' + a.person + (a.duty_name ? ' — ' + a.duty_name : '');
        var desc = 'Duty Rota Shift\nPerson: ' + a.person +
                   (a.duty_name ? '\nShift: ' + a.duty_name : '') +
                   '\nTime: ' + a.start + ' - ' + a.end +
                   (a.notes ? '\nNotes: ' + a.notes : '');

        var existing = cal.getEvents(times.start, times.end);
        var duplicate = existing.some(function(ev) {
          var evTitle = stripDonePrefix(ev.getTitle());
          return evTitle === title &&
                 Math.abs(ev.getStartTime().getTime() - times.start.getTime()) < 60000;
        });

        if (duplicate) {
          skipped++;
        } else {
          var ev = cal.createEvent(title, times.start, times.end, { description: desc });
          ev.setColor(PRIORITY_COLOR_MAP['normal']); // Cyan
          created++;
        }
      });

      return { success: true, created: created, skipped: skipped, total: filtered.length };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /* ── Discord message pattern helpers (Pattern A + colored dots via ANSI) ── */
  var ANSI_RESET = '\u001b[0m';
  var DC_TH_DAYS = { Mon: 'จันทร์', Tue: 'อังคาร', Wed: 'พุธ', Thu: 'พฤหัสบดี', Fri: 'ศุกร์', Sat: 'เสาร์', Sun: 'อาทิตย์' };
  var DC_EN_DAYS = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
  var DC_TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  var DC_EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function dcDate(d, isTh, withYear) {
    var s = d.getDate() + ' ' + (isTh ? DC_TH_MONTHS : DC_EN_MONTHS)[d.getMonth()];
    if (withYear) s += ' ' + (isTh ? d.getFullYear() + 543 : d.getFullYear());
    return s;
  }
  function dcRange(mon, sun, isTh) {
    if (mon.getMonth() === sun.getMonth()) return mon.getDate() + ' – ' + dcDate(sun, isTh, true);
    return dcDate(mon, isTh, false) + ' – ' + dcDate(sun, isTh, true);
  }
  function dcTime(t) { return String(t) === '24:00' ? '00:00' : String(t); }
  function dcDot(ansi) { return '\u001b[1;' + ansi + 'm●' + ANSI_RESET; }

  /** Shift label + ANSI color (33 yellow, 34 blue, 32 green, 36 cyan, 35 magenta) */
  function dcShiftMeta(start, end, isTh) {
    var key = String(start) + '-' + (String(end) === '00:00' ? '24:00' : String(end));
    var presets = {
      '07:00-15:00': { th: 'เช้า รามาฯ',     en: 'Morning Rama',     c: 33 },
      '15:00-23:00': { th: 'บ่าย รามาฯ',     en: 'Afternoon Rama',   c: 34 },
      '08:00-16:00': { th: 'เช้า นอกรามาฯ',  en: 'Morning Ext',      c: 32 },
      '16:00-24:00': { th: 'บ่าย นอกรามาฯ',  en: 'Afternoon Ext',    c: 36 },
      '00:00-08:00': { th: 'ดึก นอกรามาฯ',   en: 'Night Ext',        c: 35 }
    };
    var p = presets[key];
    if (!p) {
      var h = parseInt(String(start).split(':')[0], 10) || 0;
      p = (h < 6 || h >= 21) ? { th: 'เวรดึก', en: 'Night', c: 35 }
        : (h < 12) ? { th: 'เวรเช้า', en: 'Morning', c: 33 }
        : { th: 'เวรบ่าย', en: 'Afternoon', c: 34 };
    }
    return { label: isTh ? p.th : p.en, ansi: p.c };
  }

  /** Pad label to a fixed visual width (Thai combining marks don't take width) */
  function dcPad(s, width) {
    var visible = String(s).replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length;
    return s + new Array(Math.max(1, width - visible + 1)).join(' ');
  }

  /**
   * Send weekly duty rota summary to Discord via Webhook
   * @param {Object} options { weekStart: string, member: 'all'|string, lang: 'th'|'en' }
   */
  function sendDutyToDiscord(options) {
    try {
      options = options || {};
      var weekStartStr = options.weekStart || '';
      var memberFilter = options.member || 'all';
      var isTh = options.lang !== 'en';

      var dutyRes = SheetsService.getDutyData();
      if (!dutyRes || !dutyRes.success) {
        return { success: false, error: (dutyRes && dutyRes.error) || 'Could not read duty data' };
      }

      var assignments = (dutyRes.data && dutyRes.data.assignments) || [];
      var filtered = assignments.filter(function(a) {
        if (weekStartStr && a.week_start && a.week_start !== weekStartStr) return false;
        if (memberFilter !== 'all' && String(a.person).toLowerCase() !== String(memberFilter).toLowerCase()) return false;
        return true;
      });

      var dutyDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      var fields = [];
      var people = {};

      dutyDays.forEach(function(dayCode) {
        var dayShifts = filtered.filter(function(a) { return a.day === dayCode; });
        if (dayShifts.length === 0) return;

        dayShifts.sort(function(a, b) { return String(a.start).localeCompare(String(b.start)); });
        var times = buildDutyShiftDates(weekStartStr, dayCode, '08:00', '12:00');

        var lines = dayShifts.map(function(s) {
          people[String(s.person).toLowerCase()] = true;
          var m = dcShiftMeta(s.start, s.end, isTh);
          return dcDot(m.ansi) + ' ' + dcPad(m.label, 15) +
                 dcTime(s.start) + ' – ' + dcTime(s.end) + '   ' +
                 '\u001b[1;37m' + s.person + ANSI_RESET +
                 (s.notes ? '  (' + s.notes + ')' : '');
        });

        fields.push({
          name: (isTh ? DC_TH_DAYS : DC_EN_DAYS)[dayCode] + ' ' + dcDate(times.shiftDay, isTh, false),
          value: ('```ansi\n' + lines.join('\n')).substring(0, 1016) + '\n```',
          inline: false
        });
      });

      if (fields.length === 0) {
        fields.push({
          name: isTh ? 'ไม่มีเวรในสัปดาห์นี้' : 'No shifts scheduled',
          value: isTh ? 'ไม่พบเวรที่ตรงกับตัวกรองที่เลือก' : 'There are no duty assignments matching the selected filter.',
          inline: false
        });
      }

      var titleWeek = isTh ? 'สัปดาห์นี้' : 'This week';
      if (weekStartStr && /^\d{4}-\d{2}-\d{2}$/.test(weekStartStr)) {
        titleWeek = dcRange(buildDutyShiftDates(weekStartStr, 'Mon', '08:00', '12:00').shiftDay,
                            buildDutyShiftDates(weekStartStr, 'Sun', '08:00', '12:00').shiftDay, isTh);
      }
      var peopleCount = Object.keys(people).length;

      var payload = {
        embeds: [{
          author: { name: isTh ? 'UniPlan • ตารางเวร' : 'UniPlan • Duty Rota', icon_url: DISCORD_ICON_BASE + 'duty.png' },
          title: (isTh ? 'ตารางเวร ' : 'Duty Rota ') + titleWeek + (memberFilter !== 'all' ? ' • ' + memberFilter : ''),
          description: isTh
            ? 'รวม **' + filtered.length + '** เวร • **' + peopleCount + '** คน'
            : '**' + filtered.length + '** shifts • **' + peopleCount + '** people',
          color: 6514417, // #6366f1
          thumbnail: { url: DISCORD_ICON_BASE + 'duty.png' },
          fields: fields,
          footer: { text: isTh ? 'UniPlan • อัปเดตล่าสุด' : 'UniPlan • Last updated', icon_url: DISCORD_ICON_BASE + 'uniplan.png' },
          timestamp: new Date().toISOString()
        }]
      };

      var webhookUrl = resolveDiscordWebhookUrl(options.channelId, 'duty');
      if (!webhookUrl) {
        return { success: false, error: isTh ? 'ยังไม่ได้ตั้งค่าช่องทาง Discord (เปิดเมนูตั้งค่าเพื่อเพิ่ม Webhook)' : 'No Discord webhook configured. Open Settings to add a channel.' };
      }

      var sendRes = postDiscordWebhook_(webhookUrl, payload, isTh);
      if (!sendRes.success) return sendRes;

      return { success: true, count: filtered.length };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Helper: Compute exact Date object from week_start (YYYY-MM-DD), day key (monday..sunday), and HH:MM
   */
  function buildClassDates(weekStartStr, dayKey, startHHMM, endHHMM) {
    var classDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    var dayIdx = classDays.indexOf(String(dayKey || 'monday').toLowerCase());
    if (dayIdx === -1) dayIdx = 0;

    var baseDate;
    if (weekStartStr && /^\d{4}-\d{2}-\d{2}$/.test(weekStartStr)) {
      var p = weekStartStr.split('-');
      baseDate = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
    } else {
      var now = new Date();
      var dow = now.getDay();
      var diff = (dow === 0) ? -6 : 1 - dow;
      baseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
    }

    var classDay = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + dayIdx);
    var sp = String(startHHMM || '08:00').split(':');
    var ep = String(endHHMM || '10:00').split(':');

    var startDate = new Date(classDay.getFullYear(), classDay.getMonth(), classDay.getDate(), parseInt(sp[0], 10) || 0, parseInt(sp[1], 10) || 0, 0);
    var endDate = new Date(classDay.getFullYear(), classDay.getMonth(), classDay.getDate(), parseInt(ep[0], 10) || 0, parseInt(ep[1], 10) || 0, 0);
    if (endDate.getTime() <= startDate.getTime()) {
      endDate = new Date(startDate.getTime() + 3600000);
    }
    return { start: startDate, end: endDate, classDay: classDay };
  }

  /**
   * Sync class schedule to Google Calendar
   * @param {Object} options { subjectCode: 'all'|string, weekStart: 'all'|string }
   */
  function syncClassesToCalendar(options) {
    try {
      options = options || {};
      var subjectFilter = options.subjectCode || 'all';
      var weekStartFilter = options.weekStart || 'all';

      var clsRes = SheetsService.getAllClasses();
      if (!clsRes || !clsRes.success) {
        return { success: false, error: (clsRes && clsRes.error) || 'Could not read class schedule' };
      }

      var allClasses = clsRes.data || [];
      var filtered = allClasses.filter(function(c) {
        if (subjectFilter !== 'all' && String(c.subject_code).toLowerCase() !== String(subjectFilter).toLowerCase()) return false;
        if (weekStartFilter !== 'all' && c.week_start && c.week_start !== weekStartFilter) return false;
        return true;
      });

      if (filtered.length === 0) {
        return { success: true, created: 0, skipped: 0, total: 0 };
      }

      var cal = getOrCreateDedicatedCalendar(options.calendarId);
      var created = 0;
      var skipped = 0;

      filtered.forEach(function(c) {
        var times = buildClassDates(c.week_start, c.day, c.start_time, c.end_time);
        var title = '[Class] ' + c.subject_code + (c.subject_name ? ' — ' + c.subject_name : '');
        var descLines = [
          'Class Session: ' + c.subject_code + (c.subject_name ? ' — ' + c.subject_name : ''),
          'Time: ' + c.start_time + ' - ' + c.end_time
        ];
        if (c.room) descLines.push('Room: ' + c.room);
        if (c.slide_url) descLines.push('Slides / Handout: ' + c.slide_url);
        if (c.meeting_url) descLines.push('Online Meeting: ' + c.meeting_url);
        if (c.session_notes) descLines.push('Notes: ' + c.session_notes);

        var existing = cal.getEvents(times.start, times.end);
        var duplicate = existing.some(function(ev) {
          var evTitle = stripDonePrefix(ev.getTitle());
          return evTitle === title &&
                 Math.abs(ev.getStartTime().getTime() - times.start.getTime()) < 60000;
        });

        if (duplicate) {
          skipped++;
        } else {
          var evOpts = { description: descLines.join('\n') };
          if (c.room) evOpts.location = c.room;
          var ev = cal.createEvent(title, times.start, times.end, evOpts);
          ev.setColor('10'); // Basil / Green for Classes
          created++;
        }
      });

      return { success: true, created: created, skipped: skipped, total: filtered.length };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Send weekly class schedule summary to Discord via Webhook
   * @param {Object} options { weekStart: string, subjectCode: 'all'|string, lang: 'th'|'en' }
   */
  function sendClassesToDiscord(options) {
    try {
      options = options || {};
      var weekStartStr = options.weekStart || '';
      var subjectFilter = options.subjectCode || 'all';
      var isTh = options.lang !== 'en';
      var EXAM_RE = /สอบ|OSCE|SAQ|MCQ|Quiz|Exam|Final|Midterm|ปลายภาค|กลางภาค/i;

      var clsRes = SheetsService.getAllClasses();
      if (!clsRes || !clsRes.success) {
        return { success: false, error: (clsRes && clsRes.error) || 'Could not read class schedule' };
      }

      var allClasses = clsRes.data || [];
      var filtered = allClasses.filter(function(c) {
        if (weekStartStr && c.week_start && c.week_start !== weekStartStr) return false;
        if (subjectFilter !== 'all' && String(c.subject_code).toLowerCase() !== String(subjectFilter).toLowerCase()) return false;
        return true;
      });

      var dayMap = [
        { key: 'monday',    code: 'Mon' },
        { key: 'tuesday',   code: 'Tue' },
        { key: 'wednesday', code: 'Wed' },
        { key: 'thursday',  code: 'Thu' },
        { key: 'friday',    code: 'Fri' },
        { key: 'saturday',  code: 'Sat' },
        { key: 'sunday',    code: 'Sun' }
      ];
      var fields = [];
      var examCount = 0;

      dayMap.forEach(function(dObj) {
        var dayClasses = filtered.filter(function(c) { return String(c.day).toLowerCase() === dObj.key; });
        if (dayClasses.length === 0) return;

        dayClasses.sort(function(a, b) { return String(a.start_time).localeCompare(String(b.start_time)); });
        var times = buildClassDates(weekStartStr, dObj.key, '08:00', '10:00');

        var lines = [];
        var links = [];
        dayClasses.forEach(function(c) {
          var isExam = EXAM_RE.test((c.subject_code || '') + ' ' + (c.subject_name || '') + ' ' + (c.session_notes || ''));
          if (isExam) examCount++;
          var h = parseInt(String(c.start_time).split(':')[0], 10) || 0;
          var ansi = isExam ? 31 : (h < 12 ? 33 : (h < 17 ? 34 : 35));
          lines.push(dcDot(ansi) + ' ' + c.start_time + ' – ' + c.end_time + '   ' +
                     (isExam ? '\u001b[1;31m' + (isTh ? 'สอบ ' : 'Exam ') : '\u001b[1;37m') + c.subject_code + ANSI_RESET +
                     (c.subject_name ? ' — ' + c.subject_name : '') +
                     (c.room ? '   ' + (isTh ? 'ห้อง ' : 'Room ') + c.room : ''));
          if (c.session_notes) lines.push('    ' + c.session_notes);
          var l = [];
          if (c.slide_url && /^https?:\/\//i.test(String(c.slide_url).trim())) l.push('[Slides](' + String(c.slide_url).trim() + ')');
          if (c.meeting_url && /^https?:\/\//i.test(String(c.meeting_url).trim())) l.push('[Join](' + String(c.meeting_url).trim() + ')');
          if (l.length) links.push('**' + c.subject_code + '** • ' + l.join(' • '));
        });

        var linkText = links.length ? '\n' + links.join('\n') : '';
        var block = '```ansi\n' + lines.join('\n');
        block = block.substring(0, 1016 - linkText.length) + '\n```';
        fields.push({
          name: (isTh ? DC_TH_DAYS : DC_EN_DAYS)[dObj.code] + ' ' + dcDate(times.classDay, isTh, false),
          value: (block + linkText).substring(0, 1024),
          inline: false
        });
      });

      if (fields.length === 0) {
        fields.push({
          name: isTh ? 'ไม่มีคาบเรียนในสัปดาห์นี้' : 'No classes scheduled',
          value: isTh ? 'ไม่พบคาบเรียนที่ตรงกับตัวกรองที่เลือก' : 'There are no classes matching the selected filter.',
          inline: false
        });
      }

      var titleWeek = isTh ? 'สัปดาห์นี้' : 'This week';
      if (weekStartStr && /^\d{4}-\d{2}-\d{2}$/.test(weekStartStr)) {
        titleWeek = dcRange(buildClassDates(weekStartStr, 'monday', '08:00', '10:00').classDay,
                            buildClassDates(weekStartStr, 'sunday', '08:00', '10:00').classDay, isTh);
      }
      var desc = isTh ? 'รวม **' + filtered.length + '** คาบ' : '**' + filtered.length + '** sessions';
      if (examCount > 0) desc += isTh ? ' • สัปดาห์สอบ **' + examCount + '** วิชา' : ' • Exam week **' + examCount + '** ' + (examCount === 1 ? 'exam' : 'exams');

      var payload = {
        embeds: [{
          author: { name: isTh ? 'UniPlan • ตารางเรียน' : 'UniPlan • Class Timetable', icon_url: DISCORD_ICON_BASE + 'class.png' },
          title: (isTh ? 'ตารางเรียน ' : 'Class Timetable ') + titleWeek + (subjectFilter !== 'all' ? ' • ' + subjectFilter : ''),
          description: desc,
          color: examCount > 0 ? 14427686 : 1096065, // #dc2626 on exam weeks, otherwise #10b981
          thumbnail: { url: DISCORD_ICON_BASE + 'class.png' },
          fields: fields,
          footer: { text: isTh ? 'UniPlan • อัปเดตล่าสุด' : 'UniPlan • Last updated', icon_url: DISCORD_ICON_BASE + 'uniplan.png' },
          timestamp: new Date().toISOString()
        }]
      };

      var webhookUrl = resolveDiscordWebhookUrl(options.channelId, 'class');
      if (!webhookUrl) {
        return { success: false, error: isTh ? 'ยังไม่ได้ตั้งค่าช่องทาง Discord (เปิดเมนูตั้งค่าเพื่อเพิ่ม Webhook)' : 'No Discord webhook configured. Open Settings to add a channel.' };
      }

      var sendRes = postDiscordWebhook_(webhookUrl, payload, isTh);
      if (!sendRes.success) return sendRes;

      return { success: true, count: filtered.length };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  function maskDiscordWebhookUrl_(url) {
    var s = String(url || '');
    var idx = s.indexOf('/webhooks/');
    if (idx === -1) return 'discord.com/••••';
    var parts = s.substring(idx + 10).split('/');
    return 'discord.com/.../' + (parts[0] || '') + '/' + ((parts[1] || '').substring(0, 6)) + '••••';
  }

  /**
   * List all accessible Google Calendars + saved integration settings (webhook tokens are ALWAYS masked!)
   */
  function getIntegrationSettings() {
    try {
      var cfg = readIntegrationConfig();
      var calendars = [];
      var activeCalId = '';
      try { activeCalId = getOrCreateDedicatedCalendar().getId(); } catch (e) {}

      try {
        var allCals = CalendarApp.getAllCalendars();
        for (var i = 0; i < allCals.length; i++) {
          var c = allCals[i];
          var cid = c.getId();
          if (cid === THAI_HOLIDAY_CALENDAR_ID) continue;
          calendars.push({
            id: cid,
            name: c.getName() || cid,
            color: c.getColor() || '#6366f1',
            isOwned: c.isOwnedByMe ? c.isOwnedByMe() : false,
            isPrimary: cid === (cfg.primaryCalendarId || activeCalId)
          });
        }
      } catch (e) {}

      // Never expose raw webhook secrets to the browser
      var maskedChannels = (cfg.channels || []).map(function(ch) {
        return {
          id: ch.id,
          name: ch.name,
          type: ch.type || 'discord',
          target: ch.target || 'both',
          urlMasked: maskDiscordWebhookUrl_(ch.url)
        };
      });

      var pinEnabled = false;
      try { pinEnabled = (typeof isAccessPinEnabled_ === 'function') ? isAccessPinEnabled_() : false; } catch (e) {}

      return {
        success: true,
        data: {
          channels: maskedChannels,
          defaultDutyChannelId: cfg.defaultDutyChannelId,
          defaultClassChannelId: cfg.defaultClassChannelId,
          primaryCalendarId: cfg.primaryCalendarId || activeCalId,
          extraCalendarIds: cfg.extraCalendarIds,
          calendars: calendars,
          pinEnabled: pinEnabled
        }
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Save notification channels & calendar preferences to GAS Script Properties.
   * Existing channels retain their stored secret URL on the server unless a new URL is provided.
   */
  function saveIntegrationSettings(settings) {
    try {
      settings = settings || {};
      var existing = readIntegrationConfig();
      var existingById = {};
      (existing.channels || []).forEach(function(ec) {
        if (ec && ec.id && ec.url) existingById[ec.id] = ec.url;
      });

      var channels = Array.isArray(settings.channels) ? settings.channels : [];
      var cleanChannels = [];
      for (var i = 0; i < channels.length; i++) {
        var ch = channels[i];
        if (!ch) continue;
        var u = ch.url ? String(ch.url).trim() : (ch.id && existingById[ch.id] ? existingById[ch.id] : '');
        if (!u) continue;
        if (!isValidDiscordWebhook(u)) {
          return { success: false, error: 'Invalid Discord Webhook URL' };
        }
        cleanChannels.push({
          id: ch.id || ('ch_' + Date.now() + '_' + i),
          name: String(ch.name || 'Discord').trim().substring(0, 60),
          type: 'discord',
          url: u,
          target: ch.target || 'both'
        });
      }

      var saved = writeIntegrationConfig({
        channels: cleanChannels,
        defaultDutyChannelId: settings.defaultDutyChannelId || '',
        defaultClassChannelId: settings.defaultClassChannelId || '',
        primaryCalendarId: settings.primaryCalendarId || '',
        extraCalendarIds: Array.isArray(settings.extraCalendarIds) ? settings.extraCalendarIds : []
      });

      return {
        success: true,
        data: {
          channels: saved.channels.map(function(c) {
            return { id: c.id, name: c.name, type: c.type, target: c.target, urlMasked: maskDiscordWebhookUrl_(c.url) };
          }),
          defaultDutyChannelId: saved.defaultDutyChannelId,
          defaultClassChannelId: saved.defaultClassChannelId,
          primaryCalendarId: saved.primaryCalendarId,
          extraCalendarIds: saved.extraCalendarIds
        }
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Create a new Google Calendar in the user's Google account
   */
  function createUserCalendar(payload) {
    try {
      payload = payload || {};
      var name = String(payload.name || '').trim();
      if (!name) return { success: false, error: 'Calendar name is required' };
      var opts = { summary: String(payload.summary || 'Created by UniPlan').trim() };
      if (payload.color) opts.color = String(payload.color);

      var newCal = CalendarApp.createCalendar(name, opts);
      var newId = newCal.getId();

      var cfg = readIntegrationConfig();
      if (payload.setAsPrimary) {
        cfg.primaryCalendarId = newId;
      } else {
        if (cfg.extraCalendarIds.indexOf(newId) === -1) cfg.extraCalendarIds.push(newId);
      }
      writeIntegrationConfig(cfg);

      return {
        success: true,
        calendar: {
          id: newId,
          name: newCal.getName(),
          color: newCal.getColor() || '#6366f1',
          isOwned: true,
          isPrimary: !!payload.setAsPrimary
        }
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  function postDiscordWebhook_(url, payload, isTh) {
    var reqOpts = {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };
    var res = UrlFetchApp.fetch(url, reqOpts);
    var code = res.getResponseCode();
    if (code === 429) {
      var waitMs = 2000;
      try {
        var body = JSON.parse(res.getContentText() || '{}');
        if (body && body.retry_after) waitMs = Math.min(4000, Math.ceil(Number(body.retry_after) * 1000) + 200);
      } catch (e) {}
      Utilities.sleep(waitMs);
      res = UrlFetchApp.fetch(url, reqOpts);
      code = res.getResponseCode();
    }
    if (code === 429) {
      return {
        success: false,
        error: isTh
          ? 'Discord จำกัดความถี่จากเซิร์ฟเวอร์ Google ชั่วคราว (HTTP 429) กรุณารอ 10–30 วินาทีแล้วลองใหม่'
          : 'Discord temporarily rate-limited the Google server (HTTP 429). Please retry in 10–30 seconds.'
      };
    }
    if (code < 200 || code >= 300) {
      return { success: false, error: 'Discord returned HTTP ' + code };
    }
    return { success: true };
  }

  /**
   * Send Weekly or Monthly tasks summary to Discord via Webhook
   * @param {Object} options { mode: 'week'|'month', anchorDate: 'YYYY-MM-DD', status: 'active'|'all'|'done', priority: 'all'|string, channelId: string, lang: 'th'|'en' }
   */
  function sendTasksToDiscord(options) {
    try {
      options = options || {};
      var mode = options.mode === 'month' ? 'month' : 'week';
      var statusFilter = options.status || 'active';
      var priorityFilter = options.priority || 'all';
      var isTh = options.lang !== 'en';
      var tz = 'Asia/Bangkok';

      var anchor;
      if (options.anchorDate && /^\d{4}-\d{2}-\d{2}$/.test(options.anchorDate)) {
        var ap = options.anchorDate.split('-');
        anchor = new Date(parseInt(ap[0], 10), parseInt(ap[1], 10) - 1, parseInt(ap[2], 10));
      } else {
        anchor = new Date();
      }

      var rangeStart, rangeEnd, titleRange;
      var TH_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
      var EN_MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

      if (mode === 'month') {
        rangeStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 0, 0, 0);
        rangeEnd = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 23, 59, 59, 999);
        titleRange = isTh
          ? TH_MONTHS_FULL[anchor.getMonth()] + ' ' + (anchor.getFullYear() + 543)
          : EN_MONTHS_FULL[anchor.getMonth()] + ' ' + anchor.getFullYear();
      } else {
        var dow = anchor.getDay();
        var diffMon = (dow === 0) ? -6 : 1 - dow;
        rangeStart = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + diffMon, 0, 0, 0);
        rangeEnd = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() + 6, 23, 59, 59, 999);
        titleRange = dcRange(rangeStart, rangeEnd, isTh);
      }

      var taskRes = getTasksByDateRange(rangeStart.toISOString(), rangeEnd.toISOString());
      if (!taskRes || !taskRes.success) {
        return { success: false, error: (taskRes && taskRes.error) || 'Could not read tasks' };
      }

      var allTasks = (taskRes.data || []).filter(function(tk) { return !tk.isHoliday; });
      var filtered = allTasks.filter(function(tk) {
        if (statusFilter === 'active' && tk.isDone) return false;
        if (statusFilter === 'done' && !tk.isDone) return false;
        if (priorityFilter !== 'all' && tk.priority !== priorityFilter) return false;
        return true;
      });

      var priMeta = {
        urgent: { th: 'ด่วนมาก', en: 'Urgent', c: 31 },
        high:   { th: 'สำคัญ',   en: 'High',   c: 33 },
        normal: { th: 'ปกติ',    en: 'Normal', c: 36 },
        low:    { th: 'ต่ำ',     en: 'Low',    c: 32 },
        done:   { th: 'เสร็จแล้ว', en: 'Done', c: 30 }
      };
      var dayKeys = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      var urgentActive = 0, activeCount = 0, doneCount = 0;

      filtered.forEach(function(tk) {
        if (tk.isDone) doneCount++;
        else {
          activeCount++;
          if (tk.priority === 'urgent') urgentActive++;
        }
      });

      function formatTaskLine(tk, includeShortDate) {
        var p = priMeta[tk.isDone ? 'done' : (tk.priority || 'normal')] || priMeta.normal;
        var st = new Date(tk.startTime);
        var en = new Date(tk.endTime);
        var timeStr = tk.allDay
          ? (isTh ? 'ทั้งวัน      ' : 'All day     ')
          : Utilities.formatDate(st, tz, 'HH:mm') + ' – ' + Utilities.formatDate(en, tz, 'HH:mm');
        var prefix = includeShortDate ? dcPad(dcDate(st, isTh, false), 8) : '';
        var pLabel = dcPad(isTh ? p.th : p.en, 8);
        var titleTxt = tk.isDone ? ((isTh ? '[เสร็จแล้ว] ' : '[Done] ') + tk.title) : ('\u001b[1;37m' + tk.title + ANSI_RESET);
        return dcDot(p.c) + ' ' + prefix + pLabel + timeStr + '   ' + titleTxt;
      }

      // Group tasks by day (YYYY-MM-DD in Bangkok time)
      var dayMap = {};
      var dayOrder = [];
      filtered.forEach(function(tk) {
        var st = new Date(tk.startTime);
        var dk = Utilities.formatDate(st, tz, 'yyyy-MM-dd');
        if (!dayMap[dk]) {
          dayMap[dk] = { date: st, items: [] };
          dayOrder.push(dk);
        }
        dayMap[dk].items.push(tk);
      });

      var fields = [];
      if (mode === 'month' && dayOrder.length > 18) {
        // Group by week chunks so Discord never hits the 25-field limit
        var wkMap = {};
        var wkOrder = [];
        filtered.forEach(function(tk) {
          var st = new Date(tk.startTime);
          var d = st.getDay();
          var diff = (d === 0) ? -6 : 1 - d;
          var wkMon = new Date(st.getFullYear(), st.getMonth(), st.getDate() + diff);
          var wkKey = Utilities.formatDate(wkMon, tz, 'yyyy-MM-dd');
          if (!wkMap[wkKey]) {
            wkMap[wkKey] = { mon: wkMon, sun: new Date(wkMon.getFullYear(), wkMon.getMonth(), wkMon.getDate() + 6), items: [] };
            wkOrder.push(wkKey);
          }
          wkMap[wkKey].items.push(tk);
        });
        wkOrder.forEach(function(wkKey) {
          var w = wkMap[wkKey];
          var lines = w.items.map(function(tk) { return formatTaskLine(tk, true); });
          fields.push({
            name: (isTh ? 'สัปดาห์ ' : 'Week ') + dcDate(w.mon, isTh, false) + ' – ' + dcDate(w.sun, isTh, false),
            value: ('```ansi\n' + lines.join('\n')).substring(0, 1016) + '\n```',
            inline: false
          });
        });
      } else {
        dayOrder.forEach(function(dk) {
          var g = dayMap[dk];
          var dCode = dayKeys[g.date.getDay()];
          var lines = g.items.map(function(tk) { return formatTaskLine(tk, false); });
          fields.push({
            name: (isTh ? DC_TH_DAYS : DC_EN_DAYS)[dCode] + ' ' + dcDate(g.date, isTh, false),
            value: ('```ansi\n' + lines.join('\n')).substring(0, 1016) + '\n```',
            inline: false
          });
        });
      }

      if (fields.length === 0) {
        fields.push({
          name: isTh ? 'ไม่มีงานในช่วงเวลาที่เลือก' : 'No tasks in selected range',
          value: isTh ? 'ไม่พบรายการงานที่ตรงกับตัวกรอง' : 'No tasks match the selected filters.',
          inline: false
        });
      }

      var descParts = [
        isTh ? ('รวม **' + filtered.length + '** งาน') : ('**' + filtered.length + '** tasks'),
        isTh ? ('คงเหลือ **' + activeCount + '**') : ('Active **' + activeCount + '**')
      ];
      if (urgentActive > 0) descParts.push(isTh ? ('ด่วนมาก **' + urgentActive + '**') : ('Urgent **' + urgentActive + '**'));
      if (doneCount > 0) descParts.push(isTh ? ('เสร็จแล้ว **' + doneCount + '**') : ('Done **' + doneCount + '**'));

      var scopeTitle = mode === 'month'
        ? (isTh ? 'งานประจำเดือน ' : 'Monthly Tasks ')
        : (isTh ? 'งานประจำสัปดาห์ ' : 'Weekly Tasks ');

      var payload = {
        embeds: [{
          author: { name: isTh ? 'UniPlan • รายการงาน' : 'UniPlan • Tasks', icon_url: DISCORD_ICON_BASE + 'task.png' },
          title: scopeTitle + titleRange,
          description: descParts.join(' • '),
          color: urgentActive > 0 ? 14427686 : 16098851, // #dc2626 if urgent tasks, else #f59e0b
          thumbnail: { url: DISCORD_ICON_BASE + 'task.png' },
          fields: fields.slice(0, 24),
          footer: { text: isTh ? 'UniPlan • อัปเดตล่าสุด' : 'UniPlan • Last updated', icon_url: DISCORD_ICON_BASE + 'uniplan.png' },
          timestamp: new Date().toISOString()
        }]
      };

      var webhookUrl = resolveDiscordWebhookUrl(options.channelId, 'task');
      if (!webhookUrl) {
        return { success: false, error: isTh ? 'ยังไม่ได้ตั้งค่าช่องทาง Discord (เปิดเมนูตั้งค่าเพื่อเพิ่ม Webhook)' : 'No Discord webhook configured. Open Settings to add a channel.' };
      }

      var sendRes = postDiscordWebhook_(webhookUrl, payload, isTh);
      if (!sendRes.success) return sendRes;

      return { success: true, count: filtered.length, range: titleRange };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Send a test notification to a Discord Webhook (resolves stored URL by channelId on server!)
   */
  function testNotificationChannel(payload) {
    try {
      payload = payload || {};
      var url = String(payload.url || '').trim();
      var chName = String(payload.name || 'Discord').trim();
      if (!url && payload.channelId) {
        var cfg = readIntegrationConfig();
        var match = (cfg.channels || []).filter(function(c) { return c.id === payload.channelId; })[0];
        if (match) {
          url = match.url || '';
          if (!payload.name && match.name) chName = match.name;
        }
      }
      if (!isValidDiscordWebhook(url)) {
        return { success: false, error: 'Invalid Discord Webhook URL' };
      }
      var isTh = payload.lang !== 'en';
      var body = {
        embeds: [{
          author: { name: 'UniPlan • ' + chName, icon_url: DISCORD_ICON_BASE + 'uniplan.png' },
          title: isTh ? 'ทดสอบการเชื่อมต่อสำเร็จ' : 'Connection test successful',
          description: isTh
            ? 'ช่องทาง **' + chName + '** พร้อมรับการแจ้งเตือนงาน ตารางเวร และตารางเรียนจาก UniPlan แล้ว'
            : 'Channel **' + chName + '** is ready to receive Tasks, Duty Rota, and Class Timetable updates from UniPlan.',
          color: 5195493,
          thumbnail: { url: DISCORD_ICON_BASE + 'uniplan.png' },
          footer: { text: isTh ? 'UniPlan • ทดสอบระบบแจ้งเตือน' : 'UniPlan • Notification test', icon_url: DISCORD_ICON_BASE + 'uniplan.png' },
          timestamp: new Date().toISOString()
        }]
      };
      return postDiscordWebhook_(url, body, isTh);
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  return {
    getOrCreateDedicatedCalendar: getOrCreateDedicatedCalendar,
    getTasksByDateRange: getTasksByDateRange,
    createTask: createTask,
    updateTask: updateTask,
    markTaskDone: markTaskDone,
    markTaskUndone: markTaskUndone,
    deleteTask: deleteTask,
    moveTask: moveTask,
    getWeeklyStats: getWeeklyStats,
    sendTasksToDiscord: sendTasksToDiscord,
    syncDutyToCalendar: syncDutyToCalendar,
    sendDutyToDiscord: sendDutyToDiscord,
    syncClassesToCalendar: syncClassesToCalendar,
    sendClassesToDiscord: sendClassesToDiscord,
    getIntegrationSettings: getIntegrationSettings,
    saveIntegrationSettings: saveIntegrationSettings,
    createUserCalendar: createUserCalendar,
    testNotificationChannel: testNotificationChannel
  };

})();
