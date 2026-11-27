"""
네이버 로그인 자동화 (undetected-chromedriver + pyperclip)

- ID는 화면에 보이게, PW는 보이지 않게(getpass) 실행 시 직접 입력
- send_keys로 글자를 치는 대신 클립보드에 복사 → Ctrl+V 붙여넣기
- 붙여넣기가 끝나면 클립보드를 비워 비밀번호가 남지 않게 함
"""

import getpass
import platform
import time

import pyperclip
import undetected_chromedriver as uc
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

LOGIN_URL = "https://nid.naver.com/nidlogin.login"
ID_SELECTOR = "#id"
PW_SELECTOR = "#pw"
# 화면 배치에 따라 둘 중 하나만 보임
LOGIN_BUTTON_SELECTOR = "#loginBtn_column, #loginBtn_row"

# macOS는 Command, 그 외(Windows/Linux)는 Control
PASTE_KEY = Keys.COMMAND if platform.system() == "Darwin" else Keys.CONTROL


def paste_into(driver, wait, selector, text):
    """클립보드에 text를 복사한 뒤, selector 입력칸을 클릭하고 붙여넣는다."""
    field = wait.until(EC.element_to_be_clickable((By.CSS_SELECTOR, selector)))
    field.click()
    pyperclip.copy(text)
    time.sleep(0.3)
    ActionChains(driver).key_down(PASTE_KEY).send_keys("v").key_up(PASTE_KEY).perform()
    time.sleep(0.5)


def login(driver, user_id, user_pw):
    """열린 driver로 네이버 로그인. 로그인 페이지를 벗어나면 True."""
    wait = WebDriverWait(driver, 10)

    try:
        # 1. 로그인 페이지 접속
        driver.get(LOGIN_URL)

        # 2. 아이디 / 비밀번호 붙여넣기
        paste_into(driver, wait, ID_SELECTOR, user_id)
        paste_into(driver, wait, PW_SELECTOR, user_pw)
    finally:
        # 클립보드에 비밀번호가 남지 않도록 비우기
        pyperclip.copy("")

    # 3. 로그인 버튼 클릭
    login_button = wait.until(
        lambda d: next((b for b in d.find_elements(By.CSS_SELECTOR, LOGIN_BUTTON_SELECTOR) if b.is_displayed()), False)
    )
    login_button.click()

    # 4. 결과 확인: 로그인 페이지를 벗어나면 성공으로 간주
    try:
        WebDriverWait(driver, 15).until(lambda d: "nidlogin.login" not in d.current_url)
        print("로그인 페이지를 벗어났습니다. 현재 URL:", driver.current_url)
        return True
    except TimeoutException:
        print("아직 로그인 페이지입니다. 캡차/2단계 인증/새 기기 확인이 떴다면 브라우저에서 직접 처리하세요.")
        return False


def main():
    user_id = input("네이버 아이디: ").strip()
    user_pw = getpass.getpass("네이버 비밀번호(입력이 화면에 표시되지 않습니다): ")
    if not user_id or not user_pw:
        print("아이디/비밀번호 입력이 취소되었습니다.")
        return

    # Chrome 버전과 드라이버 버전이 맞지 않는다는 오류가 나면
    # uc.Chrome(version_main=설치된_크롬_메이저버전) 처럼 지정하세요. 예: version_main=131
    driver = uc.Chrome()
    login(driver, user_id, user_pw)

    input("엔터를 누르면 브라우저를 닫습니다...")
    driver.quit()


# Windows에서 undetected-chromedriver는 이 가드가 없으면 오류가 날 수 있음
if __name__ == "__main__":
    main()
