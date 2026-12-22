<div dir="rtl">

# راهنمای NetScope

## شروع
۱. برنامه را باز کنید و به **Devices** بروید.
۲. کنار دستگاه **Connect** را بزنید تا همهٔ دستگاه ضبط شود، یا با **Choose apps** فقط چند اپ را انتخاب کنید.
۳. درخواست‌ها در **Traffic** دیده می‌شوند. در پایان **Disconnect** را بزنید.

## کارهای پرکاربرد
| کار | راه |
|---|---|
| پیدا کردن درخواست | <span dir="ltr">`Ctrl+F`</span>، مثل <span dir="ltr">`status:5xx host:api duration:>1s`</span> |
| جستجو در همهٔ Sessionها | <span dir="ltr">`Ctrl+Shift+F`</span> |
| کپی JSON | دکمهٔ **Copy** یا <span dir="ltr">`Ctrl+C`</span> داخل متن |
| مقایسهٔ دو درخواست | انتخاب با <span dir="ltr">`Ctrl`</span>، راست‌کلیک، **Compare selected** |
| ساخت کد | <span dir="ltr">`Ctrl+G`</span> |
| ویرایش و ارسال دوباره | کلید <span dir="ltr">`E`</span> |
| گزارش باگ | راست‌کلیک، **Create bug report** |
| همهٔ دستورها | <span dir="ltr">`Ctrl+K`</span> |

## بخش‌ها
- **Insights:** آمار، کندترین Endpointها، درخواست‌های تکراری و مقایسهٔ دو Session.
- **API Explorer:** فهرست Endpointها و ساختار پاسخ‌ها. با **Save as baseline** ساختار فعلی را نگه دارید تا تغییرات بعدی نشان داده شود.
- **Rules:** پاسخ ساختگی، تغییر خودکار، سناریوی چندمرحله‌ای و شبیه‌سازی اینترنت کند. برای برگشت به حالت عادی، پایین صفحه **No throttling** را انتخاب کنید.
- **Devices، دکمهٔ Actions:** نمایش زندهٔ صفحه، اسکرین‌شات، ضبط ویدیو، Logcat و مدیریت اپ‌ها.
- **Sessions:** ضبط‌های ذخیره‌شده. با <span dir="ltr">`Ctrl+M`</span> لحظه‌ای مثل «ورود به کیف پول» را علامت بزنید.
- **Environments:** متغیرهایی مثل <span dir="ltr">`{{base_url}}`</span> برای Send و Rules.
- **MCP server:** اتصال به Cursor و Claude Code. راهنما در <span dir="ltr">`docs/MCP-SETUP.md`</span>.

## امنیت
- ترافیک، همراه با توکن‌های ورود، روی همین کامپیوتر ذخیره می‌شود. از **Sessions، بخش Storage** می‌توانید آن را خاموش یا محدود کنید.
- در خروجی Session، کد و گزارش باگ اطلاعات حساس به‌طور پیش‌فرض پنهان است. فایل HAR این‌طور نیست.
- Replay فقط به سرور آزمایشی می‌فرستد و درخواست‌های مالی را بدون تأیید شما اجرا نمی‌کند.

</div>
