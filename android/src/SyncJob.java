package app.terafleet.dpc;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;

public final class SyncJob extends JobService {
    private static final int ID = 1;
    private Thread running;

    static boolean ensure(Context context) {
        if (!Admin.ownsWorkProfile(context) || !Sync.registered(context)) return false;
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(ID) != null) return true;
        JobInfo job = new JobInfo.Builder(ID, new ComponentName(context, SyncJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(15 * 60_000L)
            .setBackoffCriteria(60_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
            .setPersisted(true)
            .build();
        return jobs.schedule(job) == JobScheduler.RESULT_SUCCESS;
    }

    static void cancel(Context context) {
        context.getSystemService(JobScheduler.class).cancel(ID);
    }

    @Override public boolean onStartJob(JobParameters params) {
        Handler main = new Handler(getMainLooper());
        running = new Thread(() -> {
            Thread task = Thread.currentThread();
            boolean retry = Sync.run(getApplicationContext(), "");
            main.post(() -> {
                if (running != task) return;
                running = null;
                jobFinished(params, retry);
            });
        });
        running.start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (running != null) running.interrupt();
        running = null;
        return true;
    }
}
