import { EMPTY, Observable } from 'rxjs';
import { finalize, map } from 'rxjs/operators';
import { AlarmBaseType, AlarmQuery, AlarmsFilter } from '../_models/alarm';

export const ALARM_HISTORY_PAGE_SIZE = 100;

/**
 * Alarm history loaded page by page, newest first.
 * reload() reads the newest page, loadMore() the next older one,
 * refresh() merges the newest page into what is loaded (new alarms, changed status).
 */
export class AlarmHistoryLoader {
    items: AlarmBaseType[] = [];
    hasMore = true;
    loadingMore = false;

    constructor(private readonly query: (query: AlarmQuery) => Observable<AlarmBaseType[]>,
                private readonly filter: AlarmsFilter = null,
                private readonly pageSize = ALARM_HISTORY_PAGE_SIZE) { }

    reload(): Observable<AlarmBaseType[]> {
        this.loadingMore = true;
        return this.query(this.pageQuery()).pipe(
            map(page => {
                this.items = mergeAlarmHistory([], page);
                this.hasMore = page.length >= this.pageSize;
                return this.items;
            }),
            finalize(() => this.loadingMore = false)
        );
    }

    /** Emits nothing when all history is loaded or a page is already on its way */
    loadMore(): Observable<AlarmBaseType[]> {
        if (!this.hasMore || this.loadingMore) {
            return EMPTY;
        }
        this.loadingMore = true;
        return this.query(this.pageQuery(this.items[this.items.length - 1])).pipe(
            map(page => {
                this.items = mergeAlarmHistory(this.items, page);
                this.hasMore = page.length >= this.pageSize;
                return this.items;
            }),
            finalize(() => this.loadingMore = false)
        );
    }

    refresh(): Observable<AlarmBaseType[]> {
        return this.query(this.pageQuery()).pipe(
            map(page => {
                const loaded = new Set(this.items.map(alarmHistoryKey));
                const gap = this.items.length && page.length >= this.pageSize && !page.some(alr => loaded.has(alarmHistoryKey(alr)));
                if (gap) {
                    // more new alarms than one page since the last read: start over from the newest page
                    this.items = mergeAlarmHistory([], page);
                    this.hasMore = true;
                } else {
                    this.items = mergeAlarmHistory(this.items, page);
                }
                return this.items;
            })
        );
    }

    private pageQuery(last?: AlarmBaseType): AlarmQuery {
        return <AlarmQuery>{
            limit: this.pageSize,
            filter: this.filter || undefined,
            before: last ? { ontime: last.ontime, sn: last.sn } : undefined
        };
    }
}

export function alarmHistoryKey(alarm: AlarmBaseType): string {
    return alarm.sn !== undefined && alarm.sn !== null ? `${alarm.sn}` : `${alarm.name}|${alarm.type}|${alarm.ontime}`;
}

/** Entries of 'incoming' replace loaded ones with the same key, the result is sorted newest first */
export function mergeAlarmHistory(loaded: AlarmBaseType[], incoming: AlarmBaseType[]): AlarmBaseType[] {
    const merged = new Map<string, AlarmBaseType>();
    loaded.forEach(alarm => merged.set(alarmHistoryKey(alarm), alarm));
    incoming.forEach(alarm => merged.set(alarmHistoryKey(alarm), alarm));
    return Array.from(merged.values()).sort((a, b) => (b.ontime - a.ontime) || ((b.sn ?? 0) - (a.sn ?? 0)));
}
