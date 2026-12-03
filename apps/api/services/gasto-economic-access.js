function canAccessEconomicPosition(user) {
    return user?.access?.scope === 'global' || (
        user?.access?.scope === 'institution' && user.access.jurisdictions?.length > 0
    );
}

module.exports = { canAccessEconomicPosition };
