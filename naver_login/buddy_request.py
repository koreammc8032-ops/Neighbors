"""
네이버 서로이웃 신청 자동화

1. 네이버 로그인 (naver_login.login)
2. 키워드 검색 결과에서 블로그 목록 추출 (blog_list.collect_blogs)
3. 블로그 아이디마다 서로이웃 신청 페이지에 접속해서
   서로이웃 선택 → 메시지 입력 → 그룹을 마지막 옵션으로 → 확인
   (한 블로그에서 오류가 나도 다음 블로그로 넘어감)
"""

import getpass
import json
import random
import sys
import time

import undetected_chromedriver as uc
from selenium.common.exceptions import NoAlertPresentException, TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait

from blog_list import collect_blogs
from naver_login import login

BUDDY_URL = "https://m.blog.naver.com/BuddyAddForm.naver?blogId={}"
BOTH_BUDDY_RADIO = "#bothBuddyRadio"
# 그룹 목록이 있으면 메시지 칸이 id 없는 textarea로 그려지므로 둘 다 찾음
MESSAGE_INPUT = "#inviteMessage, textarea"
GROUP_SELECT = "#buddyGroupSelect"
OK_BUTTON = "body > ui-view > div.head.type1 > a.btn_ok"
MESSAGE = "안녕하세요!"


def accept_alert(driver):
    """알림창(alert)이 떠 있으면 내용을 반환하고 닫는다."""
    try:
        alert = driver.switch_to.alert
        text = alert.text
        alert.accept()
        return text
    except NoAlertPresentException:
        return None


def request_buddy(driver, blog_id, text=MESSAGE):
    wait = WebDriverWait(driver, 10)
    driver.get(BUDDY_URL.format(blog_id))

    # 페이지 진입 시 알림창이 뜨면(이미 이웃, 신청 불가 등) 이 블로그는 건너뜀
    time.sleep(1)
    alert_text = accept_alert(driver)
    if alert_text:
        raise RuntimeError(f"알림창: {alert_text}")

    # 1. 서로이웃 추가 라디오 버튼 클릭 (가려져 있으면 JS로 클릭) 후 선택됐는지 확인
    radio = wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, BOTH_BUDDY_RADIO)))
    if not radio.is_enabled():
        raise RuntimeError("서로이웃 신청을 받지 않는 블로그입니다.")
    try:
        radio.click()
    except Exception:
        driver.execute_script("arguments[0].click();", radio)
    if not radio.is_selected():
        raise RuntimeError("서로이웃 추가 버튼이 선택되지 않았습니다.")

    # 그룹 목록은 늦게 불러와지고, 불러온 뒤 메시지 칸이 새로 그려짐
    # → 그룹 옵션이 나타날 때까지 먼저 기다림 (그룹이 없는 계정이면 5초 후 진행)
    try:
        WebDriverWait(driver, 5).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, f"{GROUP_SELECT} option"))
        )
    except TimeoutException:
        pass

    # 2. 메시지 입력칸 클릭 후 입력 (화면에 보이는 칸)
    message = wait.until(
        lambda d: next((m for m in d.find_elements(By.CSS_SELECTOR, MESSAGE_INPUT) if m.is_displayed()), False)
    )
    message.click()
    message.clear()
    message.send_keys(text)

    # 3. 그룹 선택을 마지막 옵션으로 (그룹 선택칸이 없는 계정이면 건너뜀)
    groups = driver.find_elements(By.CSS_SELECTOR, GROUP_SELECT)
    if groups:
        group = Select(groups[0])
        group.select_by_index(len(group.options) - 1)

    # 4. 확인 버튼 클릭
    wait.until(EC.element_to_be_clickable((By.CSS_SELECTOR, OK_BUTTON))).click()
    time.sleep(1)
    return accept_alert(driver)  # 완료/제한 알림이 뜨면 그 내용


def wait_manual_login(driver, timeout=180):
    """UI 모드: 사용자가 브라우저에서 캡차/2단계 인증을 끝낼 때까지 기다림."""
    print(f"브라우저에서 로그인을 직접 마무리해 주세요. (최대 {timeout}초 대기)")
    end = time.time() + timeout
    while time.time() < end:
        if "nidlogin.login" not in driver.current_url:
            print("로그인 확인됨.")
            return True
        time.sleep(1)
    return False


def run(user_id, user_pw, keyword, messages, interactive=True):
    driver = uc.Chrome()
    try:
        # 1. 로그인 (캡차/2단계 인증이 뜨면 브라우저에서 직접 처리)
        if not login(driver, user_id, user_pw):
            if interactive:
                input("브라우저에서 로그인을 마친 뒤 엔터를 누르세요...")
            elif not wait_manual_login(driver):
                print("로그인 시간 초과로 종료합니다.")
                return

        # 2. 블로그 목록 추출
        blogs = collect_blogs(driver, keyword)
        blog_ids = list(dict.fromkeys(b["blog_id"] for b in blogs))  # 순서 유지, 중복 제거
        print(f"\n'{keyword}' 블로그 {len(blog_ids)}개에 서로이웃 신청을 시작합니다.\n")

        # 3. 블로그마다 서로이웃 신청 (오류가 나도 다음으로)
        success, fail = 0, 0
        for i, blog_id in enumerate(blog_ids, 1):
            try:
                result = request_buddy(driver, blog_id, random.choice(messages))
                success += 1
                print(f"[{i}/{len(blog_ids)}] {blog_id}: 신청 완료" + (f" ({result})" if result else ""))
            except Exception as e:
                fail += 1
                accept_alert(driver)
                # 원인 분석용: 마지막으로 실패한 페이지의 HTML 저장
                with open("debug_last_fail.html", "w", encoding="utf-8") as f:
                    f.write(driver.page_source)
                print(f"[{i}/{len(blog_ids)}] {blog_id}: 실패 - {type(e).__name__}: {str(e).splitlines()[0] if str(e) else ''}")
            time.sleep(2)  # 너무 빠른 연속 신청 방지

        print(f"\n완료: 성공 {success}개, 실패 {fail}개")
        if interactive:
            input("엔터를 누르면 브라우저를 닫습니다...")
    finally:
        driver.quit()
        # 종료 시 uc가 quit()을 한 번 더 불러 'WinError 6'을 출력하는 것 방지
        driver.quit = lambda: None


def main():
    # UI 모드: 웹 화면이 stdin으로 JSON 설정을 넘겨줌 (비밀번호가 명령줄에 남지 않게)
    if "--json" in sys.argv:
        cfg = json.loads(sys.stdin.read())
        run(cfg["id"], cfg["pw"], cfg["keyword"], cfg["messages"], interactive=False)
        return

    user_id = input("네이버 아이디: ").strip()
    user_pw = getpass.getpass("네이버 비밀번호(입력이 화면에 표시되지 않습니다): ")
    keyword = input("검색 키워드: ").strip()
    if not user_id or not user_pw or not keyword:
        print("아이디/비밀번호/키워드를 모두 입력해야 합니다.")
        return
    run(user_id, user_pw, keyword, [MESSAGE])


# Windows에서 undetected-chromedriver는 이 가드가 없으면 오류가 날 수 있음
if __name__ == "__main__":
    main()
