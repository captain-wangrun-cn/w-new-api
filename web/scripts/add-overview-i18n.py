#!/usr/bin/env python3
"""Insert i18n keys into all seven locale files without touching existing values."""
import json
import io

NEW = {
    "Overview display": ("概览展示", "概覽顯示", "Affichage de l'aperçu", "Обзор", "概要表示", "Hiển thị tổng quan"),
    "Show FAQ panel": ("显示常见问答面板", "顯示常見問答面板", "Afficher le panneau FAQ", "Показывать панель FAQ", "FAQパネルを表示", "Hiển thị bảng FAQ"),
    "Show API info panel": ("显示 API 信息面板", "顯示 API 資訊面板", "Afficher le panneau d'adresses API", "Показывать панель адресов API", "API情報パネルを表示", "Hiển thị bảng thông tin API"),
    "Show announcements panel": ("显示公告面板", "顯示公告面板", "Afficher le panneau des annonces", "Показывать панель объявлений", "お知らせパネルを表示", "Hiển thị bảng thông báo"),
    "Show Uptime Kuma panel": ("显示 Uptime Kuma 面板", "顯示 Uptime Kuma 面板", "Afficher le panneau Uptime Kuma", "Показывать панель Uptime Kuma", "Uptime Kumaパネルを表示", "Hiển thị bảng Uptime Kuma"),
    "Show setup guide panel": ("显示设置引导面板", "顯示設定引導面板", "Afficher le panneau de configuration", "Показывать панель первоначальной настройки", "セットアップガイドパネルを表示", "Hiển thị bảng hướng dẫn thiết lập"),
    "Show performance health panel": ("显示性能健康面板", "顯示效能健康面板", "Afficher le panneau de santé des performances", "Показывать панель состояния производительности", "パフォーマンス健全性パネルを表示", "Hiển thị bảng tình trạng hiệu suất"),
    "Show upstream quota panel": ("显示上游额度面板", "顯示上游額度面板", "Afficher le panneau de quota amont", "Показывать панель квот провайдеров", "上流クォータパネルを表示", "Hiển thị bảng hạn mức thượng nguồn"),
    "Show all providers": ("显示全部供应商", "顯示全部供應商", "Afficher tous les fournisseurs", "Показывать всех провайдеров", "すべてのプロバイダーを表示", "Hiển thị tất cả nhà cung cấp"),
    "Show all model types": ("显示全部模型类型", "顯示全部模型類型", "Afficher tous les types de modèles", "Показывать все типы моделей", "すべてのモデルタイプを表示", "Hiển thị tất cả loại mô hình"),
    "Select items (none selected hides all)": ("选择条目（不选则全部隐藏）", "選擇條目（不選則全部隱藏）", "Sélectionner des entrées (aucune sélection masque tout)", "Выберите элементы (пустой выбор скрывает всё)", "項目を選択（未選択ですべて非表示）", "Chọn mục (không chọn sẽ ẩn tất cả)"),
    "Hides the panel without deleting its content": ("仅隐藏面板，不删除其内容", "僅隱藏面板，不刪除其內容", "Masque le panneau sans supprimer son contenu", "Скрывает панель, не удаляя её содержимое", "内容を削除せずにパネルを非表示にします", "Ẩn bảng nhưng không xóa nội dung"),
    "No upstream quota selected": ("未选择上游额度", "未選擇上游額度", "Aucun quota amont sélectionné", "Квоты провайдеров не выбраны", "上流クォータが選択されていません", "Chưa chọn hạn mức thượng nguồn"),
    "Select providers and model types in content settings": ("请在内容设置中选择供应商和模型类型", "請在內容設定中選擇供應商和模型類型", "Sélectionnez les fournisseurs et types de modèles dans les paramètres de contenu", "Выберите провайдеров и типы моделей в настройках содержимого", "コンテンツ設定でプロバイダーとモデルタイプを選択してください", "Chọn nhà cung cấp và loại mô hình trong cài đặt nội dung"),
    "Lowest remaining quota": ("最低剩余额度", "最低剩餘額度", "Quota restant le plus bas", "Минимальный остаток квоты", "最小残りクォータ", "Hạn mức còn lại thấp nhất"),
    "Highest remaining quota": ("最高剩余额度", "最高剩餘額度", "Quota restant le plus élevé", "Максимальный остаток квоты", "最大残りクォータ", "Hạn mức còn lại cao nhất"),
    "Bars show the lowest and highest remaining quota across accounts": ("进度条显示各账户的最低与最高剩余额度", "進度條顯示各帳戶的最低與最高剩餘額度", "Les barres affichent les quotas restants minimum et maximum des comptes", "Полосы показывают минимальный и максимальный остаток квоты по аккаунтам", "バーはアカウント全体の最小・最大残りクォータを示します", "Thanh hiển thị hạn mức còn lại thấp nhất và cao nhất giữa các tài khoản"),
    "Invalid upstream quota selection": ("上游额度筛选无效", "上游額度篩選無效", "Sélection de quota amont invalide", "Недопустимый выбор квот провайдеров", "上流クォータの選択が無効です", "Lựa chọn hạn mức thượng nguồn không hợp lệ"),
    "Unknown upstream quota selection": ("包含未知的上游额度筛选项", "包含未知的上游額度篩選項", "Sélection de quota amont inconnue", "Неизвестный выбор квот провайдеров", "不明な上流クォータの選択が含まれています", "Lựa chọn hạn mức thượng nguồn không xác định"),
}

LANGS = {"zh": 0, "zh-TW": 1, "fr": 2, "ru": 3, "ja": 4, "vi": 5}


def main():
    for lang, idx in LANGS.items():
        path = f"i18n/locales/{lang}.json"
        with io.open(path, encoding="utf-8") as f:
            data = json.load(f)
        translation = data["translation"]
        added = 0
        for key, values in NEW.items():
            if key in translation:
                continue  # never overwrite existing user modifications
            translation[key] = values[idx]
            added += 1
        with io.open(path, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(f"{lang}: +{added}")
    # en: base keys map to themselves
    path = "i18n/locales/en.json"
    with io.open(path, encoding="utf-8") as f:
        data = json.load(f)
    added = 0
    for key in NEW:
        if key not in data["translation"]:
            data["translation"][key] = key
            added += 1
    with io.open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"en: +{added}")


main()
