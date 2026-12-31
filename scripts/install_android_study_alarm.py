from pathlib import Path
base = Path("android/app/src/main/java/com/mohammedaziz/edutrack")
base.mkdir(parents=True, exist_ok=True)
files = {
"StudyAlarmPlugin.java": r'''package com.mohammedaziz.edutrack;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import org.json.*;
import android.content.Context;
import android.provider.Settings;
import android.net.Uri;
import android.content.Intent;
import android.app.AlarmManager;
import android.os.Build;
import android.media.RingtoneManager;
import android.media.Ringtone;
import android.media.AudioAttributes;
import android.database.Cursor;
import java.util.*;
@CapacitorPlugin(name = "StudyAlarmNative")
public class StudyAlarmPlugin extends Plugin {
  private Ringtone activePreview;

  @PluginMethod public void listRingtones(PluginCall call) {
    LinkedHashMap<String,String> available = new LinkedHashMap<>();
    int[] types = new int[] {
      RingtoneManager.TYPE_ALL,
      RingtoneManager.TYPE_ALARM,
      RingtoneManager.TYPE_RINGTONE,
      RingtoneManager.TYPE_NOTIFICATION
    };
    for (int type : types) {
      RingtoneManager manager = new RingtoneManager(getContext());
      manager.setType(type);
      Cursor cursor = null;
      try {
        cursor = manager.getCursor();
        while (cursor != null && cursor.moveToNext()) {
          Uri uri = manager.getRingtoneUri(cursor.getPosition());
          if (uri == null) continue;
          String title = cursor.getString(RingtoneManager.TITLE_COLUMN_INDEX);
          if (title == null || title.trim().isEmpty()) title = "نغمة من الهاتف";
          if (!available.containsKey(uri.toString())) available.put(uri.toString(), title);
        }
      } catch (Exception ignored) {
        // Some Android vendors restrict one ringtone category; continue with the others.
      } finally {
        if (cursor != null) cursor.close();
      }
    }

    Uri alarmDefault = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
    Uri callDefault = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
    Uri notificationDefault = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
    if (alarmDefault != null && !available.containsKey(alarmDefault.toString())) available.put(alarmDefault.toString(), "نغمة المنبّه الافتراضية");
    if (callDefault != null && !available.containsKey(callDefault.toString())) available.put(callDefault.toString(), "نغمة المكالمات الافتراضية");
    if (notificationDefault != null && !available.containsKey(notificationDefault.toString())) available.put(notificationDefault.toString(), "نغمة الإشعارات الافتراضية");

    JSArray result = new JSArray();
    for (Map.Entry<String,String> entry : available.entrySet()) {
      JSObject item = new JSObject();
      item.put("title", entry.getValue());
      item.put("uri", entry.getKey());
      result.put(item);
    }
    JSObject response = new JSObject();
    response.put("ringtones", result);
    call.resolve(response);
  }

  private void stopPreviewInternal() {
    try {
      if (activePreview != null && activePreview.isPlaying()) activePreview.stop();
    } catch (Exception ignored) {}
    activePreview = null;
  }

  @PluginMethod public void previewRingtone(PluginCall call) {
    try {
      stopPreviewInternal();
      String selected = call.getString("uri");
      if (selected == null || selected.isEmpty()) selected = "default";
      Uri uri = AlarmReceiver.resolveSound(getContext(), selected);
      if (uri == null) {
        call.reject("No system ringtone is available");
        return;
      }
      Ringtone preview = RingtoneManager.getRingtone(getContext(), uri);
      if (preview == null) {
        call.reject("Could not load the selected ringtone");
        return;
      }
      preview.setAudioAttributes(new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build());
      activePreview = preview;
      preview.play();
      call.resolve();
    } catch (Exception e) {
      stopPreviewInternal();
      call.reject("Could not preview selected ringtone", e);
    }
  }

  @PluginMethod public void stopRingtonePreview(PluginCall call) {
    stopPreviewInternal();
    call.resolve();
  }

  @PluginMethod public void schedule(PluginCall call) {
    JSArray alarms = call.getArray("alarms");
    if (alarms == null) { call.reject("alarms is required"); return; }
    Context c = getContext();
    try {
      for (int i=0;i<alarms.length();i++) {
        JSONObject item=alarms.getJSONObject(i);
        AlarmReceiver.schedule(c, item.getInt("id"), item.getLong("at"),
          item.optString("title","حان وقت الدراسة"), item.optString("body","EduTrack"), item.optString("soundUri","default"));
      }
      call.resolve();
    } catch(Exception e) { call.reject("Could not schedule native alarm", e); }
  }
  @PluginMethod public void cancel(PluginCall call) {
    JSArray ids=call.getArray("ids");
    if(ids!=null) for(int i=0;i<ids.length();i++) {
      try { AlarmReceiver.cancel(getContext(), ids.getInt(i)); } catch(Exception ignored) {}
    }
    call.resolve();
  }
  @PluginMethod public void canUseFullScreenIntent(PluginCall call) {
    boolean allowed = Build.VERSION.SDK_INT < 34 ||
      ((android.app.NotificationManager)getContext().getSystemService(Context.NOTIFICATION_SERVICE)).canUseFullScreenIntent();
    JSObject result = new JSObject();
    result.put("allowed", allowed);
    call.resolve(result);
  }
  @PluginMethod public void openFullScreenIntentSettings(PluginCall call) {
    if (Build.VERSION.SDK_INT >= 34 &&
        !((android.app.NotificationManager)getContext().getSystemService(Context.NOTIFICATION_SERVICE)).canUseFullScreenIntent()) {
      try {
        Intent settings = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
          Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(settings);
      } catch (Exception e) {
        call.reject("Could not open full-screen notification settings", e);
        return;
      }
    }
    call.resolve();
  }

  @PluginMethod public void openAppNotificationSettings(PluginCall call) {
    Context context = getContext();
    try {
      Intent settings;
      if (Build.VERSION.SDK_INT >= 26) {
        settings = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
        settings.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
      } else {
        settings = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          Uri.parse("package:" + context.getPackageName()));
      }
      settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      getActivity().startActivity(settings);
      call.resolve();
    } catch (Exception firstError) {
      try {
        Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          Uri.parse("package:" + context.getPackageName()));
        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getActivity().startActivity(fallback);
        call.resolve();
      } catch (Exception fallbackError) {
        call.reject("Could not open EduTrack notification settings", fallbackError);
      }
    }
  }
}''',
"AlarmReceiver.java": r'''package com.mohammedaziz.edutrack;
import android.app.*;
import android.content.*;
import android.os.*;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.provider.Settings;
public class AlarmReceiver extends BroadcastReceiver {
  static String channelFor(String soundUri) { return "edutrack_alarm_v2_" + Integer.toHexString((soundUri==null?"default":soundUri).hashCode()); }
  static Uri resolveSound(Context c,String soundUri) {
    if(soundUri==null || soundUri.isEmpty() || "default".equals(soundUri)) {
      Uri selected=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
      if(selected==null) selected=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
      if(selected==null) selected=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
      return selected;
    }
    return Uri.parse(soundUri);
  }
  static PendingIntent pending(Context c,int id,String title,String body,String soundUri) {
    Intent i=new Intent(c,AlarmReceiver.class).setAction("com.mohammedaziz.edutrack.ALARM."+id)
      .putExtra("alarmId",id).putExtra("alarmTitle",title).putExtra("alarmBody",body).putExtra("soundUri",soundUri);
    return PendingIntent.getBroadcast(c,id,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
  }
  static void ensureChannel(Context c,String soundUri) {
    if(Build.VERSION.SDK_INT>=26) {
      NotificationManager nm=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
      String channelId=channelFor(soundUri);
      if(nm.getNotificationChannel(channelId)!=null) return;
      NotificationChannel ch=new NotificationChannel(channelId,"منبّهات EduTrack",NotificationManager.IMPORTANCE_HIGH);
      ch.setDescription("منبّهات الدراسة مع النغمة التي اخترتها");
      ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
      ch.enableVibration(true);
      ch.setBypassDnd(false);
      ch.setSound(null, null); // AlarmRingingActivity owns playback; keep the notification channel silent.
      nm.createNotificationChannel(ch);
    }
  }
  static void schedule(Context c,int id,long at,String title,String body,String soundUri) {
    AlarmManager am=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
    PendingIntent pi=pending(c,id,title,body,soundUri);
    if(Build.VERSION.SDK_INT>=31 && !am.canScheduleExactAlarms()) {
      // Without exact-alarm access, keep the reminder scheduled using
      // Android's inexact idle-allowed API instead of rejecting it.
      if(Build.VERSION.SDK_INT>=23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
      else am.set(AlarmManager.RTC_WAKEUP,at,pi);
    } else if(Build.VERSION.SDK_INT>=23) {
      am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
    } else {
      am.setExact(AlarmManager.RTC_WAKEUP,at,pi);
    }
  }
  static void cancel(Context c,int id) {
    AlarmManager am=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
    PendingIntent pi=pending(c,id,"","","default"); am.cancel(pi); pi.cancel();
    ((NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(id);
  }
  @Override public void onReceive(Context c,Intent intent) {
    int id=intent.getIntExtra("alarmId",0);
    String title=intent.getStringExtra("alarmTitle"), body=intent.getStringExtra("alarmBody");
    String soundUri=intent.getStringExtra("soundUri");
    ensureChannel(c,soundUri);
    Intent full=new Intent(c,AlarmRingingActivity.class).putExtra("alarmId",id).putExtra("alarmTitle",title).putExtra("alarmBody",body).putExtra("soundUri",soundUri)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
    PendingIntent fullPi=PendingIntent.getActivity(c,id,full,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(c,channelFor(soundUri)):new Notification.Builder(c);
    b.setSmallIcon(c.getApplicationInfo().icon).setLargeIcon(BitmapFactory.decodeResource(c.getResources(),c.getApplicationInfo().icon))
  .setDefaults(0).setSound(null)
      .setContentTitle(title==null?"حان وقت الدراسة":title).setContentText(body==null?"EduTrack":body)
      .setCategory(Notification.CATEGORY_ALARM).setVisibility(Notification.VISIBILITY_PUBLIC)
      .setPriority(Notification.PRIORITY_MAX).setAutoCancel(false).setOngoing(true)
      .setFullScreenIntent(fullPi,true).setContentIntent(fullPi);
    ((NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(id,b.build());
    // Keep weekly alarms active until the student disables them.
    schedule(c,id,System.currentTimeMillis()+7L*24*60*60*1000,title,body,soundUri);
  }
}''',
"AlarmRingingActivity.java": r'''package com.mohammedaziz.edutrack;
import android.app.*;
import android.os.*;
import android.content.*;
import android.graphics.Color;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.media.*;
import android.animation.*;
import android.view.*;
import android.view.animation.*;
import android.widget.*;
public class AlarmRingingActivity extends Activity {
  private Ringtone ringtone; private int alarmId;
  private String alarmTitle,alarmBody,soundUri;
  private ValueAnimator ambientAnimator;
  private FrameLayout scene;
  private AmbientBackdrop backdrop;
  private int gold=0xffe8ca88, white=0xfff6f8f7, muted=0xffa8bfbd;
  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    if(Build.VERSION.SDK_INT>=27){setShowWhenLocked(true);setTurnScreenOn(true);}
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON|WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON|WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED|WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
    if(Build.VERSION.SDK_INT>=21){getWindow().setStatusBarColor(0xff0b2026);getWindow().setNavigationBarColor(0xff08171d);getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE|View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);}
    alarmId=getIntent().getIntExtra("alarmId",0);
    alarmTitle=getIntent().getStringExtra("alarmTitle"); alarmBody=getIntent().getStringExtra("alarmBody"); soundUri=getIntent().getStringExtra("soundUri");
    render(); startSound();
  }
  private GradientDrawable rounded(int color,int radius,int stroke){
    GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(radius);
    if(stroke!=0)d.setStroke(1,stroke);return d;
  }
  private TextView label(String value,int size,int color,boolean bold){
    TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);
    t.setGravity(Gravity.CENTER);t.setIncludeFontPadding(false);
    t.setTypeface(Typeface.create("sans-serif",bold?Typeface.BOLD:Typeface.NORMAL));return t;
  }
  private void animateIn(View v,long delay){
    v.setAlpha(0f);v.setTranslationY(28f);
    v.animate().alpha(1f).translationY(0f).setStartDelay(delay).setDuration(650).setInterpolator(new DecelerateInterpolator()).start();
  }
  private Button makeButton(String value,int fill,int fg,int stroke){
    Button b=new Button(this);b.setText(value);b.setTextColor(fg);b.setTextSize(15);
    b.setAllCaps(false);b.setGravity(Gravity.CENTER);b.setIncludeFontPadding(true);b.setMinHeight(54);b.setMinimumHeight(54);b.setTypeface(Typeface.create("sans-serif",Typeface.BOLD));
    b.setBackground(rounded(fill,22,stroke));b.setElevation(0);b.setPadding(12,5,12,5);b.setLineSpacing(0f,1.0f);
    if(Build.VERSION.SDK_INT>=21)b.setStateListAnimator(null);return b;
  }
  private void render(){
    float density=getResources().getDisplayMetrics().density;
    int screenHeightDp=(int)(getResources().getDisplayMetrics().heightPixels/density);
    boolean compact=screenHeightDp<=820;
    int clockSize=compact?220:250;
    int actionHeight=compact?58:64;
    scene=new FrameLayout(this);
    scene.setBackgroundColor(0xff08191f);
    backdrop=new AmbientBackdrop(this);
    scene.addView(backdrop,new FrameLayout.LayoutParams(-1,-1));
    ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setClipToPadding(false);
    scroll.setVerticalScrollBarEnabled(false);
    LinearLayout content=new LinearLayout(this);content.setOrientation(LinearLayout.VERTICAL);
    content.setGravity(Gravity.CENTER_HORIZONTAL|Gravity.TOP);content.setPadding(22,compact?12:18,22,compact?14:20);
    scroll.addView(content,new ScrollView.LayoutParams(-1,-1));
    scene.addView(scroll,new FrameLayout.LayoutParams(-1,-1));

    LinearLayout brandRow=new LinearLayout(this);brandRow.setGravity(Gravity.CENTER);brandRow.setOrientation(LinearLayout.HORIZONTAL);
    ImageView logo=new ImageView(this);
    try{logo.setImageDrawable(getPackageManager().getApplicationIcon(getPackageName()));}catch(Exception ignored){}
    logo.setBackground(rounded(0xfff5f8f6,15,0));logo.setPadding(8,8,8,8);
    LinearLayout.LayoutParams logoP=new LinearLayout.LayoutParams(38,38);logoP.rightMargin=10;brandRow.addView(logo,logoP);
    LinearLayout brandText=new LinearLayout(this);brandText.setOrientation(LinearLayout.VERTICAL);
    TextView brand=label("EDUTRACK",13,white,true);brand.setGravity(Gravity.LEFT|Gravity.CENTER_VERTICAL);
    TextView sub=label("STUDY • FOCUS • GROW",8,gold,true);sub.setGravity(Gravity.LEFT|Gravity.CENTER_VERTICAL);sub.setLetterSpacing(.16f);
    brandText.addView(brand);LinearLayout.LayoutParams subP=new LinearLayout.LayoutParams(-1,-2);subP.topMargin=3;brandText.addView(sub,subP);
    brandRow.addView(brandText);content.addView(brandRow);
    View line=new View(this);line.setBackgroundColor(0x335e8582);
    LinearLayout.LayoutParams lineP=new LinearLayout.LayoutParams(-1,1);lineP.topMargin=compact?10:16;content.addView(line,lineP);

    TextView overline=label("حان الآن موعدك",13,muted,true);
    LinearLayout.LayoutParams overP=new LinearLayout.LayoutParams(-1,-2);overP.topMargin=compact?14:20;content.addView(overline,overP);
    TextView heading=label("حان وقت الدراسة",compact?25:28,white,true);
    LinearLayout.LayoutParams headingP=new LinearLayout.LayoutParams(-1,-2);headingP.topMargin=compact?5:7;content.addView(heading,headingP);

    FrameLayout clockWrap=new FrameLayout(this);
    LinearLayout.LayoutParams clockP=new LinearLayout.LayoutParams(clockSize,clockSize);clockP.topMargin=compact?10:15;clockP.gravity=Gravity.CENTER;
    content.addView(clockWrap,clockP);
    View halo=new View(this);halo.setBackground(rounded(0x223cc7bd,140,0));
    FrameLayout.LayoutParams haloP=new FrameLayout.LayoutParams(clockSize-10,clockSize-10,Gravity.CENTER);clockWrap.addView(halo,haloP);
    View ring=new View(this);GradientDrawable ringBg=new GradientDrawable();ringBg.setShape(GradientDrawable.OVAL);ringBg.setColor(0x182caaa3);ringBg.setStroke(2,0x7775cfc1);ring.setBackground(ringBg);
    FrameLayout.LayoutParams ringP=new FrameLayout.LayoutParams(clockSize-44,clockSize-44,Gravity.CENTER);clockWrap.addView(ring,ringP);
    FrameLayout orbitPath=new FrameLayout(this);
    FrameLayout.LayoutParams orbitP=new FrameLayout.LayoutParams(clockSize-44,clockSize-44,Gravity.CENTER);clockWrap.addView(orbitPath,orbitP);
    View orbitDot=new View(this);GradientDrawable dotBg=new GradientDrawable();dotBg.setShape(GradientDrawable.OVAL);dotBg.setColor(0xfff4d99a);orbitDot.setBackground(dotBg);orbitDot.setElevation(8);
    FrameLayout.LayoutParams dotP=new FrameLayout.LayoutParams(11,11,Gravity.TOP|Gravity.CENTER_HORIZONTAL);dotP.topMargin=3;orbitPath.addView(orbitDot,dotP);
    ObjectAnimator orbitMotion=ObjectAnimator.ofFloat(orbitPath,"rotation",0f,360f);orbitMotion.setDuration(18000);orbitMotion.setRepeatCount(ValueAnimator.INFINITE);orbitMotion.setInterpolator(new LinearInterpolator());orbitMotion.start();
    LinearLayout clockFace=new LinearLayout(this);clockFace.setOrientation(LinearLayout.VERTICAL);clockFace.setGravity(Gravity.CENTER);
    clockFace.setBackground(rounded(0xe817343a,120,0x5574bcb0));
    FrameLayout.LayoutParams faceP=new FrameLayout.LayoutParams(clockSize-76,clockSize-76,Gravity.CENTER);clockWrap.addView(clockFace,faceP);
    TextView timeLabel=label("الوقت الحالي",11,muted,false);clockFace.addView(timeLabel);
    TextClock clock=new TextClock(this);clock.setFormat24Hour("HH:mm");clock.setFormat12Hour("hh:mm");
    clock.setTextColor(gold);clock.setTextSize(compact?42:46);clock.setGravity(Gravity.CENTER);
    clock.setTypeface(Typeface.create("sans-serif-light",Typeface.NORMAL));
    LinearLayout.LayoutParams timeP=new LinearLayout.LayoutParams(-1,-2);timeP.topMargin=8;clockFace.addView(clock,timeP);
    TextView date=label(new java.text.SimpleDateFormat("EEEE، d MMMM",new java.util.Locale("ar")).format(new java.util.Date()),12,muted,false);
    LinearLayout.LayoutParams dateP=new LinearLayout.LayoutParams(-1,-2);dateP.topMargin=8;clockFace.addView(date,dateP);

    LinearLayout detailCard=new LinearLayout(this);detailCard.setOrientation(LinearLayout.VERTICAL);
    detailCard.setGravity(Gravity.CENTER);detailCard.setPadding(18,compact?14:17,18,compact?14:17);
    detailCard.setBackground(rounded(0xdd17343a,23,0x5572aaa2));
    LinearLayout.LayoutParams detailP=new LinearLayout.LayoutParams(-1,-2);detailP.topMargin=compact?8:12;content.addView(detailCard,detailP);
    TextView chip=label("✦  موعدك الدراسي  ✦",11,gold,true);detailCard.addView(chip);
    TextView title=label(alarmTitle==null||alarmTitle.trim().isEmpty()?"منبّه الدراسة":alarmTitle,20,white,true);
    LinearLayout.LayoutParams titleP=new LinearLayout.LayoutParams(-1,-2);titleP.topMargin=9;detailCard.addView(title,titleP);
    if(alarmBody!=null&&!alarmBody.trim().isEmpty()){
      TextView body=label(alarmBody,13,muted,false);LinearLayout.LayoutParams bodyP=new LinearLayout.LayoutParams(-1,-2);bodyP.topMargin=6;detailCard.addView(body,bodyP);
    }

    TextView hint=label("جاهز تبدأ جلسة جديدة من الإنجاز؟",13,muted,false);
    LinearLayout.LayoutParams hintP=new LinearLayout.LayoutParams(-1,-2);hintP.topMargin=compact?14:18;content.addView(hint,hintP);
    LinearLayout actions=new LinearLayout(this);actions.setOrientation(LinearLayout.VERTICAL);actions.setGravity(Gravity.CENTER);
    LinearLayout.LayoutParams actionsP=new LinearLayout.LayoutParams(-1,-2);actionsP.topMargin=compact?10:13;content.addView(actions,actionsP);
    Button snooze=makeButton("◷   تأجيل المنبّه 5 دقائق",0xffe8ca88,0xff10282c,0);
    LinearLayout.LayoutParams snoozeP=new LinearLayout.LayoutParams(-1,actionHeight);snoozeP.bottomMargin=compact?8:10;actions.addView(snooze,snoozeP);
    snooze.setOnClickListener(v->{stopSound();AlarmReceiver.schedule(this,alarmId,System.currentTimeMillis()+5*60*1000,alarmTitle,alarmBody,soundUri);finish();});
    Button stop=makeButton("إيقاف المنبّه",0xff183a40,white,0xff59817c);
    LinearLayout.LayoutParams stopP=new LinearLayout.LayoutParams(-1,actionHeight);actions.addView(stop,stopP);
    stop.setOnClickListener(v->{stopSound();((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).cancel(alarmId);finish();});
    TextView footer=label("كل جلسة دراسة تقرّبك من هدفك",11,0xff7f9e9c,false);
    LinearLayout.LayoutParams footP=new LinearLayout.LayoutParams(-1,-2);footP.topMargin=compact?16:20;content.addView(footer,footP);

    setContentView(scene);
    animateIn(brandRow,80);animateIn(overline,170);animateIn(heading,240);
    animateIn(clockWrap,310);animateIn(detailCard,390);animateIn(hint,460);animateIn(actions,520);animateIn(footer,590);
    ambientAnimator=ValueAnimator.ofFloat(0.94f,1.06f);ambientAnimator.setDuration(2400);
    ambientAnimator.setRepeatMode(ValueAnimator.REVERSE);ambientAnimator.setRepeatCount(ValueAnimator.INFINITE);
    ambientAnimator.setInterpolator(new AccelerateDecelerateInterpolator());
    ambientAnimator.addUpdateListener(a->{float v=(Float)a.getAnimatedValue();halo.setScaleX(v);halo.setScaleY(v);ring.setAlpha(.65f+(v-.94f)*1.5f);});
    ambientAnimator.start();
  }
  private class AmbientBackdrop extends View {
    private final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
    private Shader baseShader,glowShader;
    private float[] starsX=new float[34],starsY=new float[34],starsR=new float[34];
    AmbientBackdrop(Context c){super(c);setWillNotDraw(false);setLayerType(View.LAYER_TYPE_HARDWARE,null);}
    @Override protected void onSizeChanged(int w,int h,int oldW,int oldH){
      super.onSizeChanged(w,h,oldW,oldH);
      baseShader=new LinearGradient(0,0,w,h,new int[]{0xff12343a,0xff0b2028,0xff07151c},null,Shader.TileMode.CLAMP);
      glowShader=new RadialGradient(w*.5f,h*.30f,Math.max(w*.72f,1),new int[]{0x5539b6a9,0x18318e88,0x000b2028},null,Shader.TileMode.CLAMP);
      java.util.Random random=new java.util.Random(73);
      for(int i=0;i<starsX.length;i++){starsX[i]=random.nextFloat()*w;starsY[i]=random.nextFloat()*h;starsR[i]=.7f+random.nextFloat()*1.4f;}
    }
    @Override protected void onDraw(Canvas c){
      super.onDraw(c);float w=getWidth(),h=getHeight();
      if(baseShader!=null){p.setShader(baseShader);c.drawRect(0,0,w,h,p);}
      if(glowShader!=null){p.setShader(glowShader);c.drawRect(0,0,w,h,p);}
      p.setShader(null);p.setStyle(Paint.Style.FILL);
      for(int i=0;i<starsX.length;i++){p.setColor((i%4==0)?0x55e8ca88:0x2e9ddbd0);c.drawCircle(starsX[i],starsY[i],starsR[i],p);}
      p.setColor(0x1ed8c18a);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(1);
      c.drawCircle(w*.5f,h*.30f,w*.39f,p);p.setStyle(Paint.Style.FILL);
    }
  }
  private void startSound(){
    try{android.net.Uri uri=AlarmReceiver.resolveSound(this,soundUri);if(uri==null)uri=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);if(uri==null)uri=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);if(uri==null)uri=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);ringtone=RingtoneManager.getRingtone(this,uri);if(ringtone!=null){ringtone.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());if(Build.VERSION.SDK_INT>=28)ringtone.setLooping(true);ringtone.play();}}catch(Exception ignored){}
  }
  private void stopSound(){try{if(ringtone!=null&&ringtone.isPlaying())ringtone.stop();}catch(Exception ignored){}}
  @Override protected void onDestroy(){if(ambientAnimator!=null)ambientAnimator.cancel();stopSound();super.onDestroy();}
}'''
}
for name, content in files.items():
  (base/name).write_text(content, encoding="utf-8")
manifest=Path("android/app/src/main/AndroidManifest.xml")
s=manifest.read_text(encoding="utf-8")
perms=[
  '    <uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />',
  '    <uses-permission android:name="android.permission.WAKE_LOCK" />',
  '    <uses-permission android:name="android.permission.VIBRATE" />'
]
for p in perms:
  if p.split('"')[1] not in s: s=s.replace("<application",p+"\n    <application",1)
receiver='''        <receiver android:name=".AlarmReceiver" android:enabled="true" android:exported="false" />
        <activity android:name=".AlarmRingingActivity" android:exported="false" android:excludeFromRecents="true" android:showWhenLocked="true" android:turnScreenOn="true" android:launchMode="singleTop" />'''
if ".AlarmReceiver" not in s: s=s.replace("</application>",receiver+"\n    </application>")
manifest.write_text(s,encoding="utf-8")
# Patch the MainActivity generated by Capacitor instead of assuming its package path.
candidates = list(Path("android/app/src/main/java").rglob("MainActivity.java"))
if len(candidates) != 1:
  raise SystemExit(f"Expected exactly one generated MainActivity.java, found {len(candidates)}")
main = candidates[0]
source = main.read_text(encoding="utf-8")
if "StudyAlarmPlugin.class" not in source:
  import re
  source = source.replace("import com.getcapacitor.BridgeActivity;", "import com.getcapacitor.BridgeActivity;\nimport com.mohammedaziz.edutrack.StudyAlarmPlugin;")
  match = re.search(r"(?:public|protected)\s+void\s+onCreate\s*\([^)]*\)\s*\{", source)
  if match:
    insert_at = match.end()
    source = source[:insert_at] + "\n        registerPlugin(StudyAlarmPlugin.class);" + source[insert_at:]
  else:
    class_match = re.search(r"public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{", source)
    if not class_match:
      raise SystemExit("Could not locate MainActivity class declaration")
    insert_at = class_match.end()
    source = source[:insert_at] + "\n    @Override public void onCreate(android.os.Bundle savedInstanceState) {\n        registerPlugin(StudyAlarmPlugin.class);\n        super.onCreate(savedInstanceState);\n    }" + source[insert_at:]
main.write_text(source, encoding="utf-8")
print("Registered StudyAlarmPlugin in", main)
if "StudyAlarmPlugin.class" not in main.read_text(encoding="utf-8"):
  raise SystemExit("StudyAlarmPlugin registration verification failed")
