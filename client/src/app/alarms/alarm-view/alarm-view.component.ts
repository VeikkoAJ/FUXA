import { Component, OnInit, AfterViewInit, OnDestroy, Input, ViewChild, Output, EventEmitter } from '@angular/core';
import { MatTable as MatTable, MatTableDataSource as MatTableDataSource } from '@angular/material/table';
import { MatPaginator as MatPaginator } from '@angular/material/paginator';
import { MatSort } from '@angular/material/sort';
import { Subject, Subscription, timer, empty } from 'rxjs';
import { takeUntil, switchMap, catchError } from 'rxjs/operators';

import { HmiService } from '../../_services/hmi.service';
import { TranslateService } from '@ngx-translate/core';
import { AlarmBaseType, AlarmColumns, AlarmHistoryColumns, AlarmPriorityType, AlarmStatusType } from '../../_models/alarm';

import { ConfirmDialogComponent } from '../../gui-helpers/confirm-dialog/confirm-dialog.component';
import { MatDialog as MatDialog } from '@angular/material/dialog';
import { LanguageService } from '../../_services/language.service';
import { AlarmHistoryLoader, alarmHistoryKey } from '../alarm-history-loader';

@Component({
    selector: 'app-alarm-view',
    templateUrl: './alarm-view.component.html',
    styleUrls: ['./alarm-view.component.scss']
})
export class AlarmViewComponent implements OnInit, AfterViewInit, OnDestroy {

    alarmsColumns = AlarmColumns;
    historyColumns = AlarmHistoryColumns;
    displayColumns: string[] = AlarmColumns;

    showheader = false;
    currentShowMode = 'collapse';
    alarmsPolling: any;
    statusText = { ...AlarmStatusType };
    priorityText = { ...AlarmPriorityType };
    alarmShowType = AlarmShowType;
    showType = AlarmShowType.alarms;
    alarmsLoading = false;
    historyLoader: AlarmHistoryLoader;

    @Input() autostart = false;
    @Input() showInContainer = false;
    @Input() fullview = true;
    @Output() showMode: EventEmitter<string> = new EventEmitter();

    dataSource = new MatTableDataSource([]);
    @ViewChild(MatTable, {static: false}) table: MatTable<any>;
    @ViewChild(MatSort, {static: false}) sort: MatSort;
    @ViewChild(MatPaginator, {static: false}) paginator: MatPaginator;

    private rxjsPollingTimer = timer(0, 2000);
    private destroy = new Subject<void>();
    private historySubscription: Subscription;
    private static readonly HISTORY_REFRESH_MS = 5000;
    private static readonly HISTORY_SCROLL_MARGIN_PX = 100;

    constructor(private translateService: TranslateService,
                private dialog: MatDialog,
                private languageService: LanguageService,
                private hmiService: HmiService) {
    }

    ngOnInit() {
        Object.keys(this.statusText).forEach(key => {
            this.translateService.get(this.statusText[key]).subscribe((txt: string) => { this.statusText[key] = txt; });
        });
        Object.keys(this.priorityText).forEach(key => {
            this.translateService.get(this.priorityText[key]).subscribe((txt: string) => { this.priorityText[key] = txt; });
        });
    }

    ngAfterViewInit() {
        this.displayColumns = this.alarmsColumns;
        this.dataSource.paginator = this.paginator;
        this.dataSource.sort = this.sort;
        this.table.renderRows();
        if (this.autostart) {
            this.startAskAlarmsValues();
        }
    }

    ngOnDestroy() {
        this.stopAskAlarmsValues();
        this.stopAlarmsHistory();
    }

    startAskAlarmsValues() {
        this.startPolling();
    }

    stopAskAlarmsValues() {
        this.stopPolling();
    }

    private stopPolling() {
        this.alarmsPolling = 0;
        this.destroy.next(null);
        this.destroy.complete();
    }

    private startPolling() {
        try {
            if (!this.alarmsPolling) {
                this.alarmsPolling = 1;
                this.destroy = new Subject();
                this.rxjsPollingTimer.pipe(takeUntil(this.destroy),
                    switchMap(() =>
                        this.hmiService.getAlarmsValues().pipe(
                            catchError((er) => this.handleError(er)))
                    )).subscribe(result => {
                        this.updateAlarmsList(result);
                    });
            }
        } catch (error) {
        }
    }

    private handleError(error: any) {
        return empty();
    }

    updateAlarmsList(alr: AlarmBaseType[]) {
        if (this.showType === AlarmShowType.alarms) {
            alr.forEach(alr => {
                alr.text = this.formatAlarmText(alr.text, alr.value);
                alr.group = this.languageService.getTranslation(alr.group) ?? alr.group;
                alr.status = this.getStatus(alr.status);
                alr.type = this.getPriority(alr.type);
            });
            this.dataSource.data = alr;
        }
    }

    getStatus(status: string) {
        return this.statusText[status];
    }

    getPriority(type: string) {
        return this.priorityText[type];
    }

    onAckAlarm(alarm: any) {
        this.hmiService.setAlarmAck(alarm.name).subscribe(result => {
        }, error => {
            console.error('Error setAlarmAck', error);
        });
    }

    onAckAllAlarm() {
        let dialogRef = this.dialog.open(ConfirmDialogComponent, {
            data: {
                msg: this.translateService.instant('msg.alarm-ack-all')
            },
            position: {
                top: '60px'
            }
        });

        dialogRef.afterClosed().subscribe(result => {
            if (result) {
                this.hmiService.setAlarmAck(null).subscribe(result => {
                }, error => {
                    console.error('Error onAckAllAlarm', error);
                });
            }
        });
    }

    onShowMode(mode: string) {
        this.currentShowMode = mode;
        this.showMode.emit(this.currentShowMode);
    }

    onClose() {
        this.onShowAlarms();
        this.currentShowMode = 'collapse';
        this.showMode.emit('close');
        this.stopAskAlarmsValues();
    }

    trackByAlarm = (index: number, alarm: AlarmBaseType) => alarmHistoryKey(alarm);

    onShowAlarms() {
        this.stopAlarmsHistory();
        this.showType = AlarmShowType.alarms;
        this.displayColumns = this.alarmsColumns;
        this.dataSource.paginator = this.paginator;
    }

    /** Show the newest history alarms, older ones are loaded page by page while scrolling down */
    onShowAlarmsHistory() {
        this.stopAlarmsHistory();
        this.showType = AlarmShowType.history;
        this.displayColumns = this.historyColumns;
        this.dataSource.paginator = null;
        this.dataSource.data = [];
        this.historyLoader = new AlarmHistoryLoader(query => this.hmiService.getAlarmsHistory(query));
        this.alarmsLoading = true;
        this.historySubscription = new Subscription();
        this.historySubscription.add(this.historyLoader.reload().pipe(
            catchError(err => this.handleError(err))
        ).subscribe({
            next: items => this.setHistoryList(items),
            complete: () => this.alarmsLoading = false
        }));
        this.historySubscription.add(timer(AlarmViewComponent.HISTORY_REFRESH_MS, AlarmViewComponent.HISTORY_REFRESH_MS).pipe(
            switchMap(() => this.historyLoader.refresh().pipe(catchError(err => this.handleError(err))))
        ).subscribe(items => this.setHistoryList(items)));
    }

    onLoadMoreHistory() {
        if (this.showType !== AlarmShowType.history || !this.historyLoader) {
            return;
        }
        this.historySubscription?.add(this.historyLoader.loadMore().pipe(
            catchError(err => this.handleError(err))
        ).subscribe(items => this.setHistoryList(items)));
    }

    onTableScroll(event: Event) {
        const target = <HTMLElement>event.target;
        if (target.scrollHeight - target.scrollTop - target.clientHeight < AlarmViewComponent.HISTORY_SCROLL_MARGIN_PX) {
            this.onLoadMoreHistory();
        }
    }

    private stopAlarmsHistory() {
        this.historySubscription?.unsubscribe();
        this.historySubscription = null;
        this.historyLoader = null;
        this.alarmsLoading = false;
    }

    private setHistoryList(items: AlarmBaseType[]) {
        if (this.showType !== AlarmShowType.history) {
            return;
        }
        this.dataSource.data = items.map(alr => ({
            ...alr,
            text: this.formatAlarmText(alr.text, alr.value),
            group: this.languageService.getTranslation(alr.group) ?? alr.group,
            status: this.getStatus(alr.status),
            type: this.getPriority(alr.type)
        }));
    }

    private formatAlarmText(text: string, value: any): string {
        const translatedText = this.languageService.getTranslation(text) ?? text;
        if (translatedText && value !== undefined && value !== null) {
            return translatedText.split('%d').join(String(value));
        }
        return translatedText;
    }
}

export enum AlarmShowType {
    alarms,
    history
}
