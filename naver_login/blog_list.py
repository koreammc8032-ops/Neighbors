"""
네이버 모바일 검색 결과에서 블로그 목록(글 링크 + 블로그 아이디) 추출

- 키워드는 실행 시 직접 입력
- 페이지 접속 후 '맨 아래로 스크롤 → 0.5초 대기'를 10번 반복
- .sds-comps-profile-source 요소 안의 블로그 글 링크(m.blog.naver.com/{blogId}/{글번호})에서
  글 URL과 블로그 아이디를 뽑는다
"""

import time
from urllib.parse import quote, urlparse

import undetected_chromedriver as uc
from selenium.webdriver.common.by import By

SEARCH_URL = "https://m.search.naver.com/search.naver?ssc=tab.m.all&where=m&sm=mtb_jum&query={}"
SOURCE_SELECTOR = ".sds-comps-profile-source"


def collect_blogs(driver, keyword):
    """열린 driver로 키워드 검색 결과의 블로그 목록을 [{blog_id, url}, ...]로 반환."""
    # 1. 검색 결과 페이지 접속
    driver.get(SEARCH_URL.format(quote(keyword)))

    # 2. 맨 아래로 스크롤 → 0.5초 대기, 10번 반복
    for _ in range(10):
        driver.execute_script("window.scrollTo(0, document.body.scrollHeight);")
        time.sleep(0.5)

    # 3. .sds-comps-profile-source 요소 안의 블로그 글 링크 수집
    results = []
    seen = set()
    for source in driver.find_elements(By.CSS_SELECTOR, SOURCE_SELECTOR):
        for a in source.find_elements(By.CSS_SELECTOR, "a[href*='blog.naver.com/']"):
            url = a.get_attribute("href")
            parts = urlparse(url).path.strip("/").split("/")
            if len(parts) < 2 or url in seen:  # {blogId}/{글번호} 형태만
                continue
            seen.add(url)
            results.append({"blog_id": parts[0], "url": url})
    return results


def main():
    keyword = input("검색 키워드: ").strip()
    if not keyword:
        print("키워드가 입력되지 않았습니다.")
        return

    driver = uc.Chrome()
    try:
        results = collect_blogs(driver, keyword)
    finally:
        driver.quit()

    print(f"\n'{keyword}' 블로그 {len(results)}개")
    for i, r in enumerate(results, 1):
        print(f"{i}. {r['blog_id']}\t{r['url']}")


# Windows에서 undetected-chromedriver는 이 가드가 없으면 오류가 날 수 있음
if __name__ == "__main__":
    main()
